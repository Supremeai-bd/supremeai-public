import { FilePlus2, FileCode2, X } from 'lucide-react';
import type { useCodeTabEditor } from '../tabKit/useCodeTabEditor';
type CodeCtl = ReturnType<typeof useCodeTabEditor>;

export function CodeFiles({ ctl }: { ctl: CodeCtl }) {
  const {
    projectFiles,
    deleteProjectFile,
    t,
    localFiles,
    selectedSourceValue,
    promptMode,
    setPromptMode,
    fileNameInput,
    setFileNameInput,
    selectGeneratedFile,
    selectLocalFile,
    selectPreviewBuffer,
    handleSubmitFilePrompt,
    handleDeleteLocalFile,
  } = ctl;
  return (
    <>
      {/* File Tabs Strip (Generated Project files + Preview Buffer + Scratchpad files) */}
      <div className="px-2.5 py-1.5 border-b border-slate-800/70 bg-[#080c15] flex items-center gap-1 overflow-x-auto no-scrollbar text-[11px]">
        {projectFiles.map((pf) => {
          const isActive = selectedSourceValue === `vproj::${pf.path}`;
          return (
            <div
              key={pf.path}
              className={`group inline-flex items-center gap-1.5 px-2 py-1 rounded-md border shrink-0 transition-colors ${
                isActive
                  ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-200 font-semibold'
                  : 'bg-slate-900/70 border-slate-800/80 text-slate-400 hover:text-slate-200 hover:border-slate-700'
              }`}
            >
              <button
                type="button"
                onClick={() => selectGeneratedFile(pf.path)}
                title={`${pf.path} (${pf.lang.toUpperCase()})`}
                className="inline-flex items-center gap-1 cursor-pointer"
              >
                <FileCode2 className="w-3 h-3 text-cyan-400" />
                <span className="max-w-[150px] truncate">{pf.path}</span>
              </button>
              {projectFiles.length > 1 && (
                <button
                  type="button"
                  onClick={() => deleteProjectFile(pf.path)}
                  title={t.wsDeleteFile}
                  className="opacity-60 hover:opacity-100 text-slate-400 hover:text-rose-400 cursor-pointer"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              )}
            </div>
          );
        })}

        {projectFiles.length === 0 && (
          <button
            type="button"
            onClick={selectPreviewBuffer}
            className={`px-2 py-1 rounded-md transition-colors shrink-0 cursor-pointer ${
              selectedSourceValue === ''
                ? 'bg-slate-800 text-cyan-300 font-semibold border border-cyan-500/30'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
            }`}
          >
            {t.wsPreviewBuffer}
          </button>
        )}

        {localFiles.map((lf) => {
          const isActive = selectedSourceValue === `local::${lf.id}`;
          return (
            <div
              key={lf.id}
              className={`group inline-flex items-center gap-1.5 px-2 py-1 rounded-md border shrink-0 transition-colors ${
                isActive
                  ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-200 font-semibold'
                  : 'bg-slate-900/70 border-slate-800/80 text-slate-400 hover:text-slate-200 hover:border-slate-700'
              }`}
            >
              <button
                type="button"
                onClick={() => selectLocalFile(lf)}
                onDoubleClick={() => {
                  selectLocalFile(lf);
                  setFileNameInput(lf.name);
                  setPromptMode('rename');
                }}
                title={`${lf.name} (${lf.lang.toUpperCase()})`}
                className="inline-flex items-center gap-1 cursor-pointer"
              >
                <FileCode2 className="w-3 h-3 text-cyan-400/80" />
                <span className="max-w-[130px] truncate">{lf.name}</span>
              </button>
              <button
                type="button"
                onClick={() => handleDeleteLocalFile(lf.id)}
                title={t.wsDeleteFile}
                aria-label={`${t.wsDeleteFile}: ${lf.name}`}
                className="opacity-60 hover:opacity-100 text-slate-400 hover:text-rose-400 cursor-pointer"
              >
                <X className="w-2.5 h-2.5" />
              </button>
            </div>
          );
        })}

        <button
          type="button"
          onClick={() => {
            setFileNameInput('');
            setPromptMode('create');
          }}
          title={t.wsNewFile}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-slate-400 hover:text-cyan-300 hover:bg-slate-900 transition-colors shrink-0 cursor-pointer"
        >
          <FilePlus2 className="w-3 h-3" />
          <span>+</span>
        </button>
      </div>

      {/* Inline Create / Rename / Save As Bar */}
      {promptMode !== 'none' && (
        <form
          onSubmit={handleSubmitFilePrompt}
          className="px-3 py-1.5 border-b border-slate-800/80 bg-[#0d1422] flex items-center gap-2 text-[11px]"
        >
          <input
            type="text"
            value={fileNameInput}
            onChange={(e) => setFileNameInput(e.target.value)}
            placeholder={
              promptMode === 'rename' ? t.wsRenameFilePlaceholder : t.wsCreateFilePlaceholder
            }
            autoFocus
            className="flex-1 max-w-xs bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs text-slate-100 outline-none focus:border-cyan-500"
          />
          <button
            type="submit"
            className="px-2.5 py-1 rounded bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold cursor-pointer"
          >
            {promptMode === 'create'
              ? t.wsCreateBtn
              : promptMode === 'rename'
                ? t.wsRenameFile
                : t.wsBrowserSaveBookmark}
          </button>
          <button
            type="button"
            onClick={() => setPromptMode('none')}
            className="p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
            aria-label={t.cancelBtn}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </form>
      )}
    </>
  );
}
