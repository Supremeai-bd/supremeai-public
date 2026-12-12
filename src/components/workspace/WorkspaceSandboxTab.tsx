import { useSandboxRunner } from './tabKit/useSandboxRunner';
import { SandboxToolbar } from './sandbox/SandboxToolbar';
import { SandboxSnippets } from './sandbox/SandboxSnippets';
import { SandboxOutput } from './sandbox/SandboxOutput';

export type { OutputViewMode, SandboxLogEntry, SavedSandboxSnippet } from './tabKit/sandboxRuntime';
export {
  SANDBOX_SNIPPETS_STORAGE_KEY,
  loadSavedSandboxSnippets,
  saveSandboxSnippet,
  deleteSandboxSnippet,
} from './tabKit/sandboxRuntime';

export function WorkspaceSandboxTab() {
  const ctl = useSandboxRunner();
  return (
    <div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden bg-[#060910] text-slate-200">
      <SandboxToolbar ctl={ctl} />
      <SandboxSnippets ctl={ctl} />
      <SandboxOutput ctl={ctl} />
    </div>
  );
}
