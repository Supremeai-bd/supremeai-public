import { useCodeTabEditor } from './tabKit/useCodeTabEditor';
import { CodeToolbar } from './code/CodeToolbar';
import { CodeFiles } from './code/CodeFiles';
import { CodeWorkspace } from './code/CodeWorkspace';

export type { LocalScratchpadFile } from './tabKit/codeScratchpad';
export {
  CODE_SCRATCHPAD_STORAGE_KEY,
  CODE_SCRATCHPAD_ACTIVE_KEY,
  LANG_EXTENSION_MAP,
  CODE_LANGUAGE_OPTIONS,
  inferLanguageFromFilename,
  loadActiveScratchpadId,
  saveActiveScratchpadId,
  loadLocalScratchpadFiles,
  createLocalScratchpadFile,
  saveLocalScratchpadFile,
  renameLocalScratchpadFile,
  updateLocalScratchpadContent,
  deleteLocalScratchpadFile,
} from './tabKit/codeScratchpad';

export function WorkspaceCodeTab() {
  const ctl = useCodeTabEditor();
  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-[#060910] text-slate-200 font-mono">
      <CodeToolbar ctl={ctl} />
      <CodeFiles ctl={ctl} />
      <CodeWorkspace ctl={ctl} />
    </div>
  );
}
