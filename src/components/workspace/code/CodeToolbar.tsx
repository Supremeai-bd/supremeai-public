import {
  Code2,
  Eye,
  Copy,
  Check,
  RotateCcw,
  FilePlus2,
  Trash2,
  Download,
  GitBranch,
  GitCompare,
  PanelLeft,
  BookmarkPlus,
} from 'lucide-react';
import { CODE_LANGUAGE_OPTIONS, LANG_EXTENSION_MAP } from '../tabKit/codeScratchpad';
import type { useCodeTabEditor } from '../tabKit/useCodeTabEditor';
type CodeCtl = ReturnType<typeof useCodeTabEditor>;

export function CodeToolbar({ ctl }: { ctl: CodeCtl }) {
  const {
    projectFiles,
    deleteProjectFile,
    t,
    localFiles,
    selectedSourceValue,
    draft,
    activeLang,
    showExplorer,
    setShowExplorer,
    setPromptMode,
    setFileNameInput,
    copied,
    viewMode,
    setViewMode,
    setIsGitModalOpen,
    activeVprojFile,
    activeLocalFile,
    hasDiffBaseline,
    diffSummary,
    displayTitle,
    handleLanguageChange,
    handleDeleteLocalFile,
    handleDownloadFile,
    handleApplyAndPreview,
    handleRevert,
    handleCopy,
    lineCount,
    isDirty,
    canPreviewLang,
  } = ctl;
  return (
    <>
      {/* Toolbar */}
      <div className="px-3 py-2 border-b border-slate-800/90 flex flex-wrap items-center justify-between gap-2 bg-[#0b101b]">
        <div className="flex items-center gap-2 text-[11px] min-w-0">
          <button
            type="button"
            onClick={() => setShowExplorer((v) => !v)}
            aria-pressed={showExplorer}
            title={t.wsCodeToggleExplorer}
            className={`p-1.5 rounded-lg border transition-colors cursor-pointer shrink-0 ${
              showExplorer
                ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300'
                : 'border-slate-800 text-slate-400 hover:text-cyan-300'
            }`}
          >
            <PanelLeft className="w-3.5 h-3.5" />
          </button>
          <Code2 className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
          <span className="font-semibold text-slate-200 truncate max-w-[150px]">
            {displayTitle}
          </span>
          <span className="text-slate-600">·</span>
          <span className="text-slate-400 shrink-0">
            {lineCount} {t.wsLinesLabel}
          </span>
          {activeLocalFile && (
            <span className="text-[10px] text-emerald-400/90 shrink-0 hidden sm:inline">
              · {t.wsAutoSaved}
            </span>
          )}
          {!selectedSourceValue && !isDirty && draft.trim() && (
            <span className="text-[10px] text-emerald-400/80 shrink-0 hidden md:inline">
              · {t.wsLiveAutoPreviewHint}
            </span>
          )}
          {isDirty && (
            <span className="text-[10px] text-amber-400 font-semibold shrink-0">
              ● {t.wsUnsavedEdits}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {/* Code | Diff Segmented Switch */}
          <div className="flex items-center p-0.5 rounded-lg bg-slate-900 border border-slate-800 text-[11px]">
            <button
              type="button"
              onClick={() => setViewMode('code')}
              className={`px-2 py-0.5 rounded-md font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                viewMode === 'code'
                  ? 'bg-slate-800 text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {t.wsCodeMode}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('diff')}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                viewMode === 'diff'
                  ? 'bg-slate-800 text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <GitCompare className="w-3 h-3" />
              <span>{t.wsDiffMode}</span>
              {hasDiffBaseline && diffSummary.hasChanges && (
                <span className="text-[10px] font-mono tabular-nums text-emerald-400">
                  +{diffSummary.additions}/-{diffSummary.deletions}
                </span>
              )}
            </button>
          </div>

          {/* Language Selector */}
          <select
            value={activeLang}
            onChange={(e) => handleLanguageChange(e.target.value)}
            aria-label={t.wsCodeLanguageLabel}
            title={t.wsCodeLanguageLabel}
            className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 hover:border-cyan-500/40 text-[11px] text-cyan-300 font-semibold uppercase outline-none focus:border-cyan-500 cursor-pointer"
          >
            {!CODE_LANGUAGE_OPTIONS.includes(
              activeLang as (typeof CODE_LANGUAGE_OPTIONS)[number]
            ) && <option value={activeLang}>{activeLang.toUpperCase()}</option>}
            {CODE_LANGUAGE_OPTIONS.map((langOpt) => (
              <option key={langOpt} value={langOpt}>
                {langOpt.toUpperCase()}
              </option>
            ))}
          </select>

          {/* New Virtual File */}
          <button
            type="button"
            onClick={() => {
              setFileNameInput('');
              setPromptMode((m) => (m === 'create' ? 'none' : 'create'));
            }}
            title={t.wsNewFile}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-800 hover:border-cyan-500/40 text-[11px] text-slate-300 hover:text-cyan-300 transition-colors cursor-pointer"
          >
            <FilePlus2 className="w-3 h-3 text-cyan-400" />
            <span className="hidden sm:inline">{t.wsNewFile}</span>
          </button>

          {/* Save Current Code as Local Scratchpad */}
          <button
            type="button"
            onClick={() => {
              const fallbackName =
                activeVprojFile?.path.split('/').pop() ||
                activeLocalFile?.name ||
                `scratch-${localFiles.length + 1}.${LANG_EXTENSION_MAP[activeLang] || 'txt'}`;
              setFileNameInput(fallbackName);
              setPromptMode((m) => (m === 'saveAs' ? 'none' : 'saveAs'));
            }}
            disabled={!draft.trim()}
            title={t.wsSaveLocalFile}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-800 hover:border-cyan-500/40 text-[11px] text-slate-300 hover:text-cyan-300 disabled:opacity-40 transition-colors cursor-pointer"
          >
            <BookmarkPlus className="w-3 h-3 text-cyan-400" />
            <span className="hidden lg:inline">{t.wsSaveLocalFile}</span>
          </button>

          {/* Delete Active File */}
          {(activeVprojFile || activeLocalFile) && (
            <button
              type="button"
              onClick={() =>
                activeVprojFile
                  ? deleteProjectFile(activeVprojFile.path)
                  : handleDeleteLocalFile(activeLocalFile?.id)
              }
              title={t.wsDeleteFile}
              className="p-1.5 rounded-lg border border-rose-500/30 text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          )}

          {isDirty && (
            <button
              type="button"
              onClick={handleRevert}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-amber-500/30 text-[11px] text-amber-300 hover:bg-amber-500/10 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>{t.wsRevertBtn}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleCopy}
            title={t.copyBtn}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-800 hover:border-slate-700 text-[11px] text-slate-300 hover:text-white transition-colors cursor-pointer"
          >
            {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
          </button>

          <button
            type="button"
            onClick={() => setIsGitModalOpen(true)}
            disabled={!draft.trim() && projectFiles.length === 0}
            title={t.wsExportGit}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-800 hover:border-cyan-500/40 text-[11px] text-slate-300 hover:text-cyan-300 disabled:opacity-40 transition-colors cursor-pointer"
          >
            <GitBranch className="w-3 h-3 text-cyan-400" />
            <span className="hidden lg:inline">{t.wsExportGit}</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadFile}
            title={projectFiles.length > 1 ? t.wsDownloadProjectZip : t.wsDownloadFile}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-800 hover:border-slate-700 text-[11px] text-slate-300 hover:text-white transition-colors cursor-pointer"
          >
            <Download className="w-3 h-3" />
            {projectFiles.length > 1 && <span className="hidden xl:inline">.zip</span>}
          </button>

          {canPreviewLang && (
            <button
              type="button"
              onClick={handleApplyAndPreview}
              title={t.wsApplyPreview}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-cyan-500/35 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-300 font-semibold text-[11px] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Eye className="w-3 h-3" />
              <span>{t.wsJumpToPreview}</span>
            </button>
          )}
        </div>
      </div>
    </>
  );
}
