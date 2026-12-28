import {
  Play,
  Square,
  RotateCcw,
  ShieldCheck,
  Terminal,
  Eye,
  Columns,
  Copy,
  Check,
  Clock,
  FilePlus2,
  BookmarkPlus,
} from 'lucide-react';
import type { useSandboxRunner } from '../tabKit/useSandboxRunner';
type SandboxCtl = ReturnType<typeof useSandboxRunner>;

export function SandboxToolbar({ ctl }: { ctl: SandboxCtl }) {
  const {
    updateSandboxCode,
    t,
    codeDraft,
    selectedLang,
    viewMode,
    setViewMode,
    isRunning,
    lastDurationMs,
    copied,
    setIsSavingSnippet,
    stopExecution,
    runCode,
    handleResetVm,
    handleNewClear,
    detectedRuntimeLabel,
    handleCopy,
  } = ctl;
  return (
    <>
      {/* Top Ephemeral Sandbox Toolbar */}
      <div className="px-3 py-2 border-b border-slate-800/90 flex items-center justify-between gap-2 flex-wrap bg-[#0b101b] shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-[10px] font-mono">
            <ShieldCheck className="w-3 h-3" />
            <span>{t.wsIsolatedVm}</span>
          </span>

          {/* বাংলা মন্তব্য: ভাষা বাছাইয়ের ড্রপডাউন নেই — কোড দেখে সিস্টেম নিজেই রানটাইম ঠিক করে। */}
          <span
            data-testid="sandbox-detected-runtime"
            title={t.wsAutoDetectedRuntime}
            className="px-2 py-0.5 rounded-md bg-slate-900 border border-slate-700/80 text-[10px] font-mono text-cyan-300"
          >
            {detectedRuntimeLabel}
          </span>

          {lastDurationMs !== null && (
            <span className="hidden sm:inline-flex items-center gap-1 text-[10px] font-mono text-slate-400">
              <Clock className="w-3 h-3 text-cyan-400" />
              {lastDurationMs}ms
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {/* Output View Toggle */}
          <div className="flex items-center p-0.5 rounded-lg bg-slate-900 border border-slate-800">
            <button
              type="button"
              onClick={() => setViewMode('console')}
              title="Console Only"
              aria-label="Console Only"
              className={`p-1 rounded text-[11px] cursor-pointer ${
                viewMode === 'console'
                  ? 'bg-slate-800 text-cyan-400'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Terminal className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('split')}
              title="Split Console + DOM"
              aria-label="Split Console + DOM"
              className={`p-1 rounded text-[11px] cursor-pointer ${
                viewMode === 'split'
                  ? 'bg-slate-800 text-cyan-400'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Columns className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('dom')}
              title="Rendered DOM Output"
              aria-label="Rendered DOM Output"
              className={`p-1 rounded text-[11px] cursor-pointer ${
                viewMode === 'dom'
                  ? 'bg-slate-800 text-cyan-400'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={handleNewClear}
            title={t.wsNewClear}
            aria-label={t.wsNewClear}
            className="p-1.5 rounded-lg border border-slate-800 hover:border-cyan-500/40 text-slate-400 hover:text-cyan-300 cursor-pointer"
          >
            <FilePlus2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => {
              if (!codeDraft.trim()) return;
              setIsSavingSnippet((prev) => !prev);
            }}
            title={t.wsSaveSnippet}
            aria-label={t.wsSaveSnippet}
            disabled={!codeDraft.trim()}
            className="p-1.5 rounded-lg border border-slate-800 hover:border-cyan-500/40 text-slate-400 hover:text-cyan-300 disabled:opacity-40 cursor-pointer"
          >
            <BookmarkPlus className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={handleCopy}
            title="Copy Sandbox Code"
            aria-label="Copy Sandbox Code"
            className="p-1.5 rounded-lg border border-slate-800 hover:border-slate-700 text-slate-400 hover:text-white cursor-pointer"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={handleResetVm}
            title="Destroy & Reset Ephemeral VM"
            aria-label="Destroy & Reset Ephemeral VM"
            className="p-1.5 rounded-lg border border-slate-800 hover:border-amber-500/40 text-slate-400 hover:text-amber-400 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          {isRunning ? (
            <button
              type="button"
              onClick={() => stopExecution('Execution manually stopped.')}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-rose-500 hover:bg-rose-400 text-white font-semibold text-[11px] cursor-pointer"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>{t.wsStop}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                updateSandboxCode(codeDraft, selectedLang);
                runCode(codeDraft, selectedLang);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-[11px] cursor-pointer"
            >
              <Play className="w-3 h-3 fill-current" />
              <span>{t.wsRun}</span>
            </button>
          )}
        </div>
      </div>
    </>
  );
}
