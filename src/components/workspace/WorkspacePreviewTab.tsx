import { usePreviewRenderer } from './tabKit/usePreviewRenderer';
import { PreviewToolbar } from './preview/PreviewToolbar';
import { PreviewBody } from './preview/PreviewBody';

export { buildSandboxSrcDoc } from './tabKit/previewDocument';

export function WorkspacePreviewTab() {
  const ctl = usePreviewRenderer();
  return (
    <div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
      <PreviewToolbar ctl={ctl} />
      <PreviewBody ctl={ctl} />
    </div>
  );
}
