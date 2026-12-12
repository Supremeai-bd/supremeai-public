import { useGraphTabModel } from './tabKit/useGraphTabModel';
import { GraphControls } from './graph/GraphControls';
import { GraphBuilder } from './graph/GraphBuilder';
import { GraphCanvas } from './graph/GraphCanvas';

export function WorkspaceGraphTab() {
  const ctl = useGraphTabModel();
  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-[#060910] text-slate-200">
      <GraphControls ctl={ctl} />
      <GraphBuilder ctl={ctl} />
      <GraphCanvas ctl={ctl} />
    </div>
  );
}
