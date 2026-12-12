import { Sparkles, X } from 'lucide-react';
import { STARTER_TEMPLATES, deleteSandboxSnippet } from '../tabKit/sandboxRuntime';
import type { useSandboxRunner } from '../tabKit/useSandboxRunner';
type SandboxCtl = ReturnType<typeof useSandboxRunner>;

export function SandboxSnippets({ ctl }: { ctl: SandboxCtl }) {
  const {
    updateSandboxCode,
    t,
    setCodeDraft,
    setSelectedLang,
    savedSnippets,
    setSavedSnippets,
    isSavingSnippet,
    setIsSavingSnippet,
    snippetName,
    setSnippetName,
    runCode,
    handleSaveSnippetSubmit,
  } = ctl;
  return (
    <>
      {/* Inline Save Snippet Bar */}
      {isSavingSnippet && (
        <form
          onSubmit={handleSaveSnippetSubmit}
          className="px-3 py-1.5 border-b border-slate-800/80 bg-[#090e18] flex items-center gap-2 shrink-0"
        >
          <input
            type="text"
            value={snippetName}
            onChange={(e) => setSnippetName(e.target.value)}
            placeholder={t.wsSnippetNamePrompt}
            className="flex-1 min-w-0 px-2.5 py-1 rounded-md bg-slate-900 border border-slate-700 text-[11px] font-mono text-white placeholder-slate-500 outline-none focus:border-cyan-500"
          />
          <button
            type="submit"
            className="px-2.5 py-1 rounded-md bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-[11px] cursor-pointer"
          >
            {t.wsBrowserSaveBookmark}
          </button>
          <button
            type="button"
            onClick={() => setIsSavingSnippet(false)}
            className="px-2 py-1 rounded-md bg-slate-800 text-slate-300 text-[11px] cursor-pointer"
          >
            {t.wsBrowserCancel}
          </button>
        </form>
      )}

      {/* Starter Templates & Local Saved Snippets Strip */}
      <div className="px-3 py-1.5 border-b border-slate-800/70 bg-[#080c15] flex items-center gap-1.5 overflow-x-auto shrink-0">
        <span className="inline-flex items-center gap-1 text-[10px] font-mono text-slate-500 shrink-0 mr-1">
          <Sparkles className="w-3 h-3 text-cyan-500" />
          {t.wsTemplates}
        </span>
        {STARTER_TEMPLATES.map((tpl) => (
          <button
            key={tpl.label}
            type="button"
            onClick={() => {
              setCodeDraft(tpl.code);
              setSelectedLang(tpl.lang);
              updateSandboxCode(tpl.code, tpl.lang);
              runCode(tpl.code, tpl.lang);
            }}
            className="px-2 py-0.5 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-800 hover:border-cyan-500/40 text-[10px] font-mono text-slate-300 hover:text-cyan-300 transition-colors cursor-pointer shrink-0"
          >
            {tpl.label}
          </button>
        ))}

        {savedSnippets.length > 0 && (
          <>
            <span className="text-slate-700 mx-1">|</span>
            <span className="text-[10px] font-mono text-emerald-400 shrink-0">
              {t.wsSavedSnippets}
            </span>
            {savedSnippets.map((item) => (
              <div
                key={item.id}
                className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-[10px] font-mono text-emerald-300 shrink-0"
              >
                <button
                  type="button"
                  onClick={() => {
                    setCodeDraft(item.code);
                    setSelectedLang(item.lang);
                    updateSandboxCode(item.code, item.lang);
                    runCode(item.code, item.lang);
                  }}
                  className="hover:text-white cursor-pointer"
                >
                  {item.name}
                </button>
                <button
                  type="button"
                  onClick={() => setSavedSnippets((prev) => deleteSandboxSnippet(prev, item.id))}
                  aria-label="Remove saved snippet"
                  className="p-0.5 rounded hover:bg-rose-500/20 hover:text-rose-300 cursor-pointer"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </div>
            ))}
          </>
        )}
      </div>
    </>
  );
}
