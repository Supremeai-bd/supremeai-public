import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  ExternalLink,
  ListChecks,
  Loader2,
  Plus,
  Search,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  geminiStudioService,
  type DeepResearchApiResponse,
  type DeepResearchPlanApiResponse,
} from '../../services/geminiStudioService';
import { MarkdownBlocks } from './MarkdownBlocks';

const STARTER_TOPICS = [
  'Compare 2026 open-weight vs frontier multimodal AI models for enterprise deployment',
  'Global solid-state battery commercialization timeline and manufacturing breakthroughs',
  'WebGPU adoption across browsers and real-time browser AI inference benchmarks',
];

export const DeepResearchPanel: React.FC<{
  seedQuery?: string;
  seedNonce?: number;
}> = ({ seedQuery, seedNonce }) => {
  const [topic, setTopic] = useState('');
  const [plan, setPlan] = useState<DeepResearchPlanApiResponse | null>(null);
  const [editableAngles, setEditableAngles] = useState<string[]>([]);
  const [report, setReport] = useState<DeepResearchApiResponse | null>(null);
  const [followUp, setFollowUp] = useState('');
  const [followUpBrief, setFollowUpBrief] = useState<DeepResearchApiResponse | null>(null);
  const [isPlanning, setIsPlanning] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [isFollowingUp, setIsFollowingUp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const handleDraftPlan = async (e?: React.FormEvent, overrideTopic?: string) => {
    if (e) e.preventDefault();
    const clean = (overrideTopic ?? topic).trim();
    if (!clean) {
      setError('Enter a research topic first.');
      return;
    }
    setError(null);
    setIsPlanning(true);
    try {
      const drafted = await geminiStudioService.planDeepResearch(clean);
      setPlan(drafted);
      setEditableAngles(drafted.angles);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not draft research plan.');
    } finally {
      setIsPlanning(false);
    }
  };

  // বাংলা মন্তব্য: chat থেকে seed এলে topic বসে plan নিজে থেকে draft হয় —
  // report চালানো ইউজারের angles দেখে confirm-এর পরেই (খরচ-সচেতন)। nonce guard
  // একই seed বারবার run হতে দেয় না।
  const lastSeedNonceRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (seedNonce === undefined || lastSeedNonceRef.current === seedNonce) return;
    lastSeedNonceRef.current = seedNonce;
    if (seedQuery) {
      setTopic(seedQuery);
      void handleDraftPlan(undefined, seedQuery);
    }
  }, [seedNonce]);

  const handleRunResearch = async (overrideTopic?: string, overrideAngles?: string[]) => {
    const cleanTopic = (overrideTopic ?? topic).trim();
    if (!cleanTopic) {
      setError('Enter a research topic to investigate.');
      return;
    }
    setError(null);
    setIsRunning(true);
    setFollowUpBrief(null);
    try {
      const anglesToUse = (overrideAngles ?? editableAngles).map((a) => a.trim()).filter(Boolean);
      const result = await geminiStudioService.runDeepResearch({
        topic: cleanTopic,
        ...(anglesToUse.length > 0 ? { angles: anglesToUse } : {}),
      });
      setReport(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Deep research request failed.');
    } finally {
      setIsRunning(false);
    }
  };

  const handleFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!report || !followUp.trim()) return;
    setError(null);
    setIsFollowingUp(true);
    try {
      const res = await geminiStudioService.runDeepResearch({
        topic: report.topic,
        followUpQuestion: followUp.trim(),
        previousReport: report.reportMarkdown,
      });
      setFollowUpBrief(res);
      setFollowUp('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Follow-up research failed.');
    } finally {
      setIsFollowingUp(false);
    }
  };

  const handleCopyReport = async () => {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(report.reportMarkdown);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Input Card */}
      <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-slate-900/80 backdrop-blur-md p-5 sm:p-6 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-cyan-500" />
              <span>Deep Research</span>
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
              Plan investigative angles, run multi-pass live Google Search verification, and
              synthesize a cited research report with follow-up exploration.
            </p>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleRunResearch();
          }}
          className="space-y-3"
        >
          <label htmlFor="deep-research-topic" className="sr-only">
            Research topic
          </label>
          <textarea
            id="deep-research-topic"
            rows={2}
            value={topic}
            onChange={(e) => {
              setTopic(e.target.value);
              if (error) setError(null);
            }}
            placeholder="What complex topic would you like to research deeply?"
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60 px-4 py-3 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none resize-none"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={isRunning || isPlanning}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl theme-btn-primary text-xs sm:text-sm font-semibold cursor-pointer disabled:opacity-50"
              >
                {isRunning ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Search className="w-4 h-4" />
                )}
                <span>{isRunning ? 'Researching Web...' : 'Start Deep Research'}</span>
              </button>

              <button
                type="button"
                disabled={isPlanning || isRunning}
                onClick={() => void handleDraftPlan()}
                className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 hover:border-cyan-500/60 transition-colors cursor-pointer disabled:opacity-50"
              >
                {isPlanning ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <ListChecks className="w-4 h-4 text-cyan-500" />
                )}
                <span>Draft Plan First</span>
              </button>
            </div>
          </div>
        </form>

        {/* Starter topic suggestions */}
        {!report && !plan && (
          <div className="mt-4 pt-4 border-t border-slate-200/70 dark:border-slate-800">
            <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400 mb-2">
              Suggested research briefs
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              {STARTER_TOPICS.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => {
                    setTopic(item);
                    setError(null);
                  }}
                  className="text-left p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 hover:border-cyan-500/50 bg-slate-50/50 dark:bg-slate-950/40 text-xs text-slate-700 dark:text-slate-300 transition-colors cursor-pointer leading-relaxed"
                >
                  {item}
                </button>
              ))}
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/80 dark:bg-rose-950/30 px-4 py-3 text-xs text-rose-700 dark:text-rose-300"
          >
            {error}
          </div>
        )}
      </section>

      {/* Collaborative Research Plan Editor */}
      {plan && (
        <section className="rounded-2xl border border-cyan-200/70 dark:border-cyan-900/60 bg-white/85 dark:bg-slate-900/80 p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Research Plan — Review & Refine Angles
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">{plan.objective}</p>
            </div>
            <button
              type="button"
              onClick={() => setEditableAngles((prev) => [...prev, ''])}
              disabled={editableAngles.length >= 4}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-cyan-500 cursor-pointer disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Angle</span>
            </button>
          </div>

          <div className="space-y-2">
            {editableAngles.map((angle, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <span className="text-xs font-mono text-slate-400 w-5">{idx + 1}.</span>
                <input
                  type="text"
                  aria-label={`Research angle ${idx + 1}`}
                  value={angle}
                  onChange={(e) =>
                    setEditableAngles((prev) =>
                      prev.map((val, i) => (i === idx ? e.target.value : val))
                    )
                  }
                  className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950/50 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-cyan-500 focus:outline-none"
                />
                {editableAngles.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Remove research angle ${idx + 1}`}
                    onClick={() => setEditableAngles((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-2 rounded-lg text-slate-400 hover:text-rose-500 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={isRunning}
              onClick={() => void handleRunResearch(topic, editableAngles)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl theme-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              {isRunning ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>Approve Plan & Run Research</span>
            </button>
          </div>
        </section>
      )}

      {/* Loading progress skeleton */}
      {isRunning && (
        <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 p-6 flex items-center gap-3 text-sm text-slate-600 dark:text-slate-300">
          <Loader2 className="w-5 h-5 text-cyan-500 animate-spin shrink-0" />
          <div>
            <p className="font-medium text-slate-900 dark:text-white">
              Running multi-pass live web research...
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Executing Google Search passes across each investigation angle and synthesizing
              citations.
            </p>
          </div>
        </section>
      )}

      {/* Completed Report */}
      {report && !isRunning && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Main Report Column */}
          <article className="lg:col-span-8 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/85 p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200/70 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-cyan-500" />
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Synthesized Report
                </h3>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyReport()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-cyan-500 cursor-pointer"
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copied ? 'Copied' : 'Copy Markdown'}</span>
              </button>
            </div>

            <MarkdownBlocks markdown={report.reportMarkdown} />

            {/* Follow-up Briefing */}
            {followUpBrief && (
              <div className="pt-4 border-t border-slate-200/70 dark:border-slate-800 space-y-3">
                <h4 className="text-sm font-semibold text-cyan-600 dark:text-cyan-400">
                  Follow-up Investigation
                </h4>
                <MarkdownBlocks markdown={followUpBrief.reportMarkdown} />
              </div>
            )}

            {/* Follow-up Input */}
            <form
              onSubmit={(e) => void handleFollowUp(e)}
              className="pt-4 border-t border-slate-200/70 dark:border-slate-800 flex items-center gap-2"
            >
              <label htmlFor="deep-research-followup" className="sr-only">
                Ask a follow-up question
              </label>
              <input
                id="deep-research-followup"
                type="text"
                value={followUp}
                onChange={(e) => setFollowUp(e.target.value)}
                placeholder="Ask a follow-up question to investigate deeper..."
                className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60 px-3.5 py-2.5 text-xs sm:text-sm text-slate-900 dark:text-slate-100 focus:border-cyan-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={isFollowingUp || !followUp.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl theme-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {isFollowingUp ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>Follow Up</span>
              </button>
            </form>
          </article>

          {/* Steps & Sources Rail */}
          <aside className="lg:col-span-4 space-y-4">
            <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-slate-900/80 p-4 space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Investigation Passes ({report.steps.length})
              </h3>
              <div className="space-y-2.5">
                {report.steps.map((s) => (
                  <div
                    key={s.step}
                    className="rounded-xl border border-slate-200/70 dark:border-slate-800 p-3 space-y-1.5 bg-slate-50/50 dark:bg-slate-950/40"
                  >
                    <div className="flex items-center justify-between text-[11px] font-semibold text-slate-900 dark:text-slate-100">
                      <span>{s.step}</span>
                      <span className="text-cyan-600 dark:text-cyan-400">
                        {s.sourceCount} sources
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300">{s.angle}</p>
                    {s.queries.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-1">
                        {s.queries.slice(0, 3).map((q) => (
                          <span
                            key={q}
                            className="px-2 py-0.5 rounded-md bg-slate-200/70 dark:bg-slate-800 text-[10px] text-slate-600 dark:text-slate-300"
                          >
                            {q}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-slate-900/80 p-4 space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Cited Sources ({report.citations.length})
              </h3>
              {report.citations.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No direct citation URLs returned for this pass.
                </p>
              ) : (
                <ul className="space-y-2 max-h-96 overflow-y-auto pr-1">
                  {report.citations.map((src) => (
                    <li key={src.url}>
                      <a
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block rounded-xl border border-slate-200/70 dark:border-slate-800 p-2.5 hover:border-cyan-500/60 transition-colors bg-slate-50/40 dark:bg-slate-950/40"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-xs font-medium text-slate-900 dark:text-slate-100 line-clamp-2">
                            {src.title}
                          </span>
                          <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                        </div>
                        <span className="block text-[11px] text-cyan-600 dark:text-cyan-400 mt-1 truncate">
                          {src.domain}
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
};
