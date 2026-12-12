import { Trash2, AlertTriangle } from 'lucide-react';
import type { useSandboxRunner } from '../tabKit/useSandboxRunner';
type SandboxCtl = ReturnType<typeof useSandboxRunner>;

export function SandboxOutput({ ctl }: { ctl: SandboxCtl }) {
  const {
    updateSandboxCode,
    t,
    codeDraft,
    setCodeDraft,
    selectedLang,
    viewMode,
    logs,
    setLogs,
    vmRevision,
    activeSrcDoc,
    iframeRef,
    runCode,
  } = ctl;
  return (
    <>
      {/* Main Split Editor + Output */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {/* Editable Code Buffer */}
        <div className="h-[46%] min-h-[140px] border-b border-slate-800/90 flex flex-col overflow-hidden">
          <textarea
            value={codeDraft}
            onChange={(e) => {
              const nextVal = e.target.value;
              setCodeDraft(nextVal);
              updateSandboxCode(nextVal, selectedLang);
            }}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                updateSandboxCode(codeDraft, selectedLang);
                runCode(codeDraft, selectedLang);
                return;
              }
              if (e.key === 'Tab') {
                e.preventDefault();
                const target = e.currentTarget;
                const start = target.selectionStart;
                const end = target.selectionEnd;
                const next = codeDraft.slice(0, start) + '  ' + codeDraft.slice(end);
                setCodeDraft(next);
                updateSandboxCode(next, selectedLang);
                requestAnimationFrame(() => {
                  target.selectionStart = target.selectionEnd = start + 2;
                });
              }
            }}
            spellCheck={false}
            aria-label="Ephemeral sandbox code editor"
            placeholder={t.wsSandboxPlaceholder}
            className="flex-1 w-full p-3 bg-[#060910] text-xs font-mono leading-relaxed text-cyan-100 focus:outline-none resize-none overflow-y-auto"
          />
        </div>

        {/* Output Area (Console Logs + Isolated DOM Frame) */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {(viewMode === 'console' || viewMode === 'split') && (
            <div
              className={`${
                viewMode === 'split' && activeSrcDoc
                  ? 'w-1/2 border-r border-slate-800/90'
                  : 'flex-1'
              } min-w-0 flex flex-col overflow-hidden bg-[#05080f]`}
            >
              <div className="px-3 py-1.5 border-b border-slate-800/80 flex items-center justify-between text-[10px] font-mono text-slate-400 shrink-0">
                <span>{t.wsSandboxConsole}</span>
                <button
                  type="button"
                  onClick={() => setLogs([])}
                  title={t.clear}
                  className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-200 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>{t.clear}</span>
                </button>
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-1.5 font-mono text-[11px]">
                {logs.length === 0 ? (
                  <div className="text-slate-500 italic">{t.wsConsoleEmpty}</div>
                ) : (
                  logs.map((entry) => (
                    <div
                      key={entry.id}
                      className={`px-2 py-1 rounded border leading-relaxed whitespace-pre-wrap break-words ${
                        entry.level === 'error'
                          ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                          : entry.level === 'warn'
                            ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                            : entry.level === 'result'
                              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                              : entry.level === 'info'
                                ? 'bg-cyan-500/10 border-cyan-500/25 text-cyan-200'
                                : entry.level === 'system'
                                  ? 'bg-slate-900/70 border-slate-800 text-slate-400'
                                  : 'bg-slate-900/40 border-slate-800/60 text-slate-200'
                      }`}
                    >
                      <span className="text-[9px] text-slate-500 mr-2">[{entry.timestamp}]</span>
                      {entry.level === 'error' && (
                        <AlertTriangle className="w-3 h-3 inline mr-1 text-rose-400" />
                      )}
                      {entry.level === 'result' && (
                        <span className="text-[10px] text-emerald-400 font-semibold mr-1.5">
                          =&gt;
                        </span>
                      )}
                      <span>{entry.text}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {(viewMode === 'dom' || (viewMode === 'split' && activeSrcDoc)) && (
            <div className="flex-1 min-w-0 flex flex-col overflow-hidden bg-[#070b12]">
              <div className="px-3 py-1.5 border-b border-slate-800/80 flex items-center justify-between text-[10px] font-mono text-slate-400 shrink-0">
                <span>{t.wsDomStage}</span>
                <span className="text-emerald-400">{activeSrcDoc ? t.wsActive : t.wsIdle}</span>
              </div>
              {activeSrcDoc ? (
                <iframe
                  key={vmRevision}
                  ref={iframeRef}
                  title="Ephemeral Client-Side Code Sandbox"
                  sandbox="allow-scripts"
                  srcDoc={activeSrcDoc}
                  className="flex-1 w-full h-full border-0 bg-transparent"
                />
              ) : (
                <div className="flex-1 flex items-center justify-center p-4 text-center text-xs text-slate-500 font-mono">
                  {t.wsDomEmpty}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Hidden isolated execution frame when Console-only view is chosen */}
      {viewMode === 'console' && activeSrcDoc && (
        <iframe
          key={vmRevision}
          ref={iframeRef}
          title="Ephemeral Headless Sandbox Frame"
          sandbox="allow-scripts"
          srcDoc={activeSrcDoc}
          className="hidden"
          aria-hidden="true"
        />
      )}
    </>
  );
}
