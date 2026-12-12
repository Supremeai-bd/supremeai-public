import { ArrowRight, X } from 'lucide-react';
import type { useGraphTabModel } from '../tabKit/useGraphTabModel';
type GraphCtl = ReturnType<typeof useGraphTabModel>;

export function GraphBuilder({ ctl }: { ctl: GraphCtl }) {
  const {
    t,
    graphMode,
    customGraph,
    activePanel,
    setActivePanel,
    newNodeLabel,
    setNewNodeLabel,
    newNodeCategory,
    setNewNodeCategory,
    edgeSourceId,
    setEdgeSourceId,
    edgeTargetId,
    setEdgeTargetId,
    edgeLabel,
    setEdgeLabel,
    mermaidDraft,
    setMermaidDraft,
    handleAddNode,
    handleAddEdge,
    handleImportMermaid,
  } = ctl;
  return (
    <>
      {/* Inline Custom Builder Forms */}
      {graphMode === 'custom' && activePanel === 'node' && (
        <form
          onSubmit={handleAddNode}
          className="px-3 py-2 border-b border-slate-800 bg-slate-900/95 flex flex-wrap items-center gap-2 text-xs"
        >
          <input
            type="text"
            value={newNodeLabel}
            onChange={(e) => setNewNodeLabel(e.target.value)}
            placeholder={t.wsGraphNodeLabelPlaceholder}
            autoFocus
            className="flex-1 min-w-[150px] max-w-xs bg-slate-950 border border-slate-700 rounded px-2.5 py-1 text-xs text-white outline-none focus:border-cyan-500"
          />
          <input
            type="text"
            value={newNodeCategory}
            onChange={(e) => setNewNodeCategory(e.target.value)}
            placeholder={t.wsGraphCategoryPlaceholder}
            className="w-36 bg-slate-950 border border-slate-700 rounded px-2.5 py-1 text-xs text-white outline-none focus:border-cyan-500"
          />
          <button
            type="submit"
            className="px-3 py-1 rounded bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold cursor-pointer"
          >
            {t.addBtn}
          </button>
          <button
            type="button"
            onClick={() => setActivePanel('none')}
            className="p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
            aria-label={t.cancelBtn}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </form>
      )}

      {graphMode === 'custom' && activePanel === 'edge' && (
        <form
          onSubmit={handleAddEdge}
          className="px-3 py-2 border-b border-slate-800 bg-slate-900/95 flex flex-wrap items-center gap-2 text-xs"
        >
          <select
            value={edgeSourceId}
            onChange={(e) => setEdgeSourceId(e.target.value)}
            aria-label={t.wsGraphEdgeSource}
            className="bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs text-slate-100"
          >
            {customGraph.nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.data.label}
              </option>
            ))}
          </select>
          <ArrowRight className="w-3.5 h-3.5 text-slate-500" />
          <select
            value={edgeTargetId}
            onChange={(e) => setEdgeTargetId(e.target.value)}
            aria-label={t.wsGraphEdgeTarget}
            className="bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs text-slate-100"
          >
            {customGraph.nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.data.label}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={edgeLabel}
            onChange={(e) => setEdgeLabel(e.target.value)}
            placeholder={t.wsGraphEdgeLabelPlaceholder}
            className="w-40 bg-slate-950 border border-slate-700 rounded px-2.5 py-1 text-xs text-white outline-none focus:border-cyan-500"
          />
          <button
            type="submit"
            className="px-3 py-1 rounded bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold cursor-pointer"
          >
            {t.addBtn}
          </button>
          <button
            type="button"
            onClick={() => setActivePanel('none')}
            className="p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
            aria-label={t.cancelBtn}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </form>
      )}

      {graphMode === 'custom' && activePanel === 'mermaid' && (
        <form
          onSubmit={handleImportMermaid}
          className="px-3 py-2 border-b border-slate-800 bg-slate-900/95 flex flex-col gap-2 text-xs"
        >
          <textarea
            value={mermaidDraft}
            onChange={(e) => setMermaidDraft(e.target.value)}
            rows={3}
            placeholder={t.wsGraphMermaidPlaceholder}
            className="w-full bg-slate-950 border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-cyan-100 outline-none focus:border-cyan-500"
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setActivePanel('none')}
              className="px-2.5 py-1 rounded border border-slate-700 text-slate-300 hover:text-white cursor-pointer"
            >
              {t.cancelBtn}
            </button>
            <button
              type="submit"
              className="px-3 py-1 rounded bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold cursor-pointer"
            >
              {t.wsGraphImportMermaid}
            </button>
          </div>
        </form>
      )}
    </>
  );
}
