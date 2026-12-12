import { Check, RotateCcw, FilePlus2, FileCode2, Search, FileText } from 'lucide-react';
import { GitExportModal } from '.././GitExportModal';
import { WorkspaceSourceEditor } from '.././WorkspaceSourceEditor';
import type { useCodeTabEditor } from '../tabKit/useCodeTabEditor';
type CodeCtl = ReturnType<typeof useCodeTabEditor>;

export function CodeWorkspace({ ctl }: { ctl: CodeCtl }) {
  const {
    projectTitle,
    projectFiles,
    acceptPreviewDiff,
    revertPreviewDiff,
    t,
    selectedSourceValue,
    draft,
    activeLang,
    showExplorer,
    explorerQuery,
    setExplorerQuery,
    setPromptMode,
    setFileNameInput,
    viewMode,
    setViewMode,
    isGitModalOpen,
    setIsGitModalOpen,
    editorRef,
    activeVprojFile,
    activeLocalFile,
    hasDiffBaseline,
    diffLines,
    diffSummary,
    filteredGeneratedFiles,
    filteredLocalFiles,
    filteredProjectFiles,
    selectGeneratedFile,
    selectLocalFile,
    selectPreviewBuffer,
    handleSourceChange,
    handleDraftChange,
    handleApplyAndPreview,
  } = ctl;
  return (
    <>
      {/* Main Workspace Area: Collapsible AI Studio File Explorer + Editor/Diff */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {showExplorer && (
          <aside className="w-52 sm:w-56 shrink-0 border-r border-slate-800/80 bg-[#080c15] flex flex-col overflow-hidden">
            <div className="px-2.5 py-2 border-b border-slate-800/70 flex items-center justify-between gap-1.5">
              <span className="text-[11px] font-sans font-semibold text-slate-300 truncate">
                {t.wsCodeExplorer}
              </span>
              <button
                type="button"
                onClick={() => {
                  setFileNameInput('');
                  setPromptMode('create');
                }}
                title={t.wsNewFile}
                className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-cyan-300 cursor-pointer"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="p-2 border-b border-slate-800/60">
              <label className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-slate-900 border border-slate-800 text-[11px]">
                <Search className="w-3 h-3 text-slate-500 shrink-0" />
                <input
                  type="text"
                  value={explorerQuery}
                  onChange={(e) => setExplorerQuery(e.target.value)}
                  placeholder={t.wsCodeFilterFiles}
                  className="w-full bg-transparent text-[11px] text-slate-200 placeholder-slate-500 outline-none"
                />
              </label>
            </div>

            <div className="flex-1 overflow-y-auto p-1.5 space-y-3 text-[11px]">
              {/* Generated Multi-File Project Group */}
              {filteredGeneratedFiles.length > 0 && (
                <div>
                  <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-cyan-400 flex items-center justify-between gap-1">
                    <span className="truncate">{t.wsGeneratedProjectGroup}</span>
                    <span className="tabular-nums text-slate-400">
                      {filteredGeneratedFiles.length}
                    </span>
                  </div>
                  <div className="space-y-0.5">
                    {filteredGeneratedFiles.map((pf) => {
                      const active = selectedSourceValue === `vproj::${pf.path}`;
                      return (
                        <button
                          key={pf.path}
                          type="button"
                          onClick={() => selectGeneratedFile(pf.path)}
                          title={pf.path}
                          className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md text-left transition-colors cursor-pointer ${
                            active
                              ? 'bg-cyan-500/15 text-cyan-300 font-semibold'
                              : 'text-slate-300 hover:bg-slate-900'
                          }`}
                        >
                          <span className="inline-flex items-center gap-2 min-w-0">
                            <FileCode2 className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                            <span className="truncate">{pf.path}</span>
                          </span>
                          <span className="text-[9px] uppercase text-slate-500 shrink-0">
                            {pf.lang}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Active Session Buffer (only when no multi-file generated project is active) */}
              {projectFiles.length === 0 && (
                <div>
                  <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    {t.wsCodeActiveBuffer}
                  </div>
                  <button
                    type="button"
                    onClick={selectPreviewBuffer}
                    className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-left transition-colors cursor-pointer ${
                      selectedSourceValue === ''
                        ? 'bg-cyan-500/15 text-cyan-300 font-semibold'
                        : 'text-slate-300 hover:bg-slate-900'
                    }`}
                  >
                    <FileCode2 className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                    <span className="truncate">{t.wsPreviewBuffer}</span>
                  </button>
                </div>
              )}

              {/* Local Scratchpad Files */}
              {filteredLocalFiles.length > 0 && (
                <div>
                  <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    {t.wsLocalFilesGroup}
                  </div>
                  <div className="space-y-0.5">
                    {filteredLocalFiles.map((lf) => {
                      const active = selectedSourceValue === `local::${lf.id}`;
                      return (
                        <button
                          key={lf.id}
                          type="button"
                          onClick={() => selectLocalFile(lf)}
                          className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-left transition-colors cursor-pointer ${
                            active
                              ? 'bg-cyan-500/15 text-cyan-300 font-semibold'
                              : 'text-slate-300 hover:bg-slate-900'
                          }`}
                        >
                          <FileCode2 className="w-3.5 h-3.5 text-emerald-400/80 shrink-0" />
                          <span className="truncate">{lf.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Project Source Files */}
              {filteredProjectFiles.length > 0 && (
                <div>
                  <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    {t.wsProjectFilesGroup}
                  </div>
                  <div className="space-y-0.5">
                    {filteredProjectFiles.map((fp) => {
                      const val = `project::${fp}`;
                      const active = selectedSourceValue === val;
                      return (
                        <button
                          key={fp}
                          type="button"
                          onClick={() => handleSourceChange(val)}
                          title={fp}
                          className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-left transition-colors cursor-pointer ${
                            active
                              ? 'bg-cyan-500/15 text-cyan-300 font-semibold'
                              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
                          }`}
                        >
                          <FileText className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          <span className="truncate">{fp}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </aside>
        )}

        <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
          {viewMode === 'diff' ? (
            <div className="flex-1 flex flex-col overflow-hidden bg-[#060910]">
              {/* Diff Action Header */}
              <div className="px-3 py-2 border-b border-slate-800/80 bg-[#0b101b] flex items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-3 font-mono tabular-nums">
                  <span className="text-emerald-400 font-semibold">
                    +{hasDiffBaseline ? diffSummary.additions : 0}
                  </span>
                  <span className="text-rose-400 font-semibold">
                    -{hasDiffBaseline ? diffSummary.deletions : 0}
                  </span>
                </div>
                {hasDiffBaseline && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        revertPreviewDiff();
                        setViewMode('code');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 font-sans font-semibold text-[11px] cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>{t.wsDiffRevertPrev}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        acceptPreviewDiff();
                        setViewMode('code');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-sans font-semibold text-[11px] cursor-pointer"
                    >
                      <Check className="w-3 h-3" />
                      <span>{t.wsDiffAccept}</span>
                    </button>
                  </div>
                )}
              </div>

              {!hasDiffBaseline ? (
                <div className="flex-1 flex items-center justify-center p-6 text-xs text-slate-500 font-sans">
                  {t.wsDiffEmpty}
                </div>
              ) : (
                <div className="flex-1 overflow-auto font-mono text-xs leading-relaxed">
                  {diffLines.map((line, idx) => (
                    <div
                      key={idx}
                      className={`flex items-stretch px-3 ${
                        line.kind === 'add'
                          ? 'bg-emerald-500/12 text-emerald-200'
                          : line.kind === 'remove'
                            ? 'bg-rose-500/12 text-rose-200'
                            : 'text-slate-400'
                      }`}
                    >
                      <span className="w-10 shrink-0 text-right pr-2 select-none text-slate-600 tabular-nums">
                        {line.oldLine ?? ''}
                      </span>
                      <span className="w-10 shrink-0 text-right pr-2 select-none text-slate-600 tabular-nums">
                        {line.newLine ?? ''}
                      </span>
                      <span className="w-5 shrink-0 select-none text-center font-bold">
                        {line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' '}
                      </span>
                      <span className="whitespace-pre">{line.content}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            /* বাংলা মন্তব্য: CodeMirror নিজেই gutter, highlighting, folding ও search/replace সামলায়। */
            <WorkspaceSourceEditor
              key={selectedSourceValue}
              ref={editorRef}
              value={draft}
              language={activeLang}
              onChange={handleDraftChange}
              onSave={handleApplyAndPreview}
              placeholder={t.wsCodePlaceholder}
            />
          )}
        </div>
      </div>

      <GitExportModal
        isOpen={isGitModalOpen}
        onClose={() => setIsGitModalOpen(false)}
        code={draft}
        lang={activeLang}
        fileName={activeVprojFile?.path || activeLocalFile?.name}
        projectFiles={projectFiles.length > 0 ? projectFiles : undefined}
        projectTitle={projectTitle || undefined}
      />
    </>
  );
}
