import {
  Search,
  RotateCw,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Plus,
  Link2,
  FileCode2,
  Trash2,
} from 'lucide-react';
import type { useGraphTabModel } from '../tabKit/useGraphTabModel';
type GraphCtl = ReturnType<typeof useGraphTabModel>;

export function GraphControls({ ctl }: { ctl: GraphCtl }) {
  const {
    t,
    graphMode,
    setGraphMode,
    customGraph,
    topologyGraph,
    isLoadingTopology,
    setSelectedNodeId,
    filterCategory,
    setFilterCategory,
    searchQuery,
    setSearchQuery,
    setZoomLevel,
    activePanel,
    setActivePanel,
    edgeSourceId,
    setEdgeSourceId,
    edgeTargetId,
    setEdgeTargetId,
    setCalculatedPath,
    activeGraph,
    fetchTopologyGraph,
    categories,
    handleClearCustomGraph,
    handleResetView,
  } = ctl;
  return (
    <>
      {/* Top Filter and Controls Bar */}
      <div className="px-3 py-2 border-b border-slate-800 bg-slate-900/90 backdrop-blur-md flex flex-wrap items-center justify-between gap-2 text-xs">
        {/* Mode Switcher + Search */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center p-0.5 rounded-lg bg-slate-800 border border-slate-700/80 text-[11px]">
            <button
              type="button"
              onClick={() => {
                setGraphMode('custom');
                setCalculatedPath(null);
                setSelectedNodeId(customGraph.nodes[0]?.id ?? null);
              }}
              className={`px-2 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                graphMode === 'custom'
                  ? 'bg-cyan-500 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {t.wsGraphModeCustom}
            </button>
            <button
              type="button"
              onClick={() => {
                setGraphMode('topology');
                setActivePanel('none');
                setCalculatedPath(null);
                setSelectedNodeId(topologyGraph.nodes[0]?.id ?? null);
              }}
              className={`px-2 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                graphMode === 'topology'
                  ? 'bg-cyan-500 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {t.wsGraphModeTopology}
            </button>
          </div>

          <div className="flex items-center gap-1.5 min-w-[140px] max-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.wsGraphSearchPlaceholder}
              className="w-full bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white placeholder-slate-400 outline-none focus:border-cyan-500 font-mono"
            />
          </div>
        </div>

        {/* Builder + Zoom Actions */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {graphMode === 'custom' && (
            <>
              <button
                type="button"
                onClick={() => setActivePanel((p) => (p === 'node' ? 'none' : 'node'))}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer ${
                  activePanel === 'node'
                    ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-300'
                    : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                }`}
              >
                <Plus className="w-3 h-3 text-cyan-400" />
                <span>{t.wsGraphAddNode.replace(/^\+\s*/, '')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!edgeSourceId && customGraph.nodes[0])
                    setEdgeSourceId(customGraph.nodes[0].id);
                  if (!edgeTargetId && customGraph.nodes[1])
                    setEdgeTargetId(customGraph.nodes[1].id);
                  setActivePanel((p) => (p === 'edge' ? 'none' : 'edge'));
                }}
                disabled={customGraph.nodes.length < 2}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-40 ${
                  activePanel === 'edge'
                    ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-300'
                    : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                }`}
              >
                <Link2 className="w-3 h-3 text-cyan-400" />
                <span>{t.wsGraphAddEdge.replace(/^\+\s*/, '')}</span>
              </button>
              <button
                type="button"
                onClick={() => setActivePanel((p) => (p === 'mermaid' ? 'none' : 'mermaid'))}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer ${
                  activePanel === 'mermaid'
                    ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-300'
                    : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                }`}
              >
                <FileCode2 className="w-3 h-3 text-cyan-400" />
                <span>{t.wsGraphImportMermaid}</span>
              </button>
              {customGraph.nodes.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearCustomGraph}
                  title={t.wsGraphClear}
                  aria-label={t.wsGraphClear}
                  className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-500/15 border border-slate-700 hover:border-rose-500/40 text-slate-400 hover:text-rose-400 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </>
          )}

          <select
            value={filterCategory}
            onChange={(e) => setFilterCategory(e.target.value)}
            className="bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-xs text-slate-200 outline-none cursor-pointer"
          >
            <option value="all">
              {t.wsGraphAllCategories} ({activeGraph.nodes.length})
            </option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setZoomLevel((z) => Math.min(2.4, Number((z + 0.15).toFixed(2))))}
            title={t.wsGraphZoomIn}
            aria-label={t.wsGraphZoomIn}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoomLevel((z) => Math.max(0.45, Number((z - 0.15).toFixed(2))))}
            title={t.wsGraphZoomOut}
            aria-label={t.wsGraphZoomOut}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleResetView}
            title={t.wsGraphResetView}
            aria-label={t.wsGraphResetView}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          {graphMode === 'topology' && (
            <button
              type="button"
              onClick={fetchTopologyGraph}
              title={t.wsGraphRefresh}
              aria-label={t.wsGraphRefresh}
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors cursor-pointer"
            >
              <RotateCw
                className={`w-3.5 h-3.5 ${isLoadingTopology ? 'animate-spin text-cyan-400' : ''}`}
              />
            </button>
          )}
        </div>
      </div>
    </>
  );
}
