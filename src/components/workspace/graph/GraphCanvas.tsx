import { GitGraph, ArrowRight, Sparkles, Trash2, X } from 'lucide-react';
import type { useGraphTabModel } from '../tabKit/useGraphTabModel';
type GraphCtl = ReturnType<typeof useGraphTabModel>;

export function GraphCanvas({ ctl }: { ctl: GraphCtl }) {
  const {
    t,
    graphMode,
    setSelectedNodeId,
    zoomLevel,
    panOffset,
    isPanning,
    setActivePanel,
    pathFromNode,
    setPathFromNode,
    pathToNode,
    setPathToNode,
    calculatedPath,
    canvasRef,
    svgRef,
    suppressClickNodeRef,
    activeGraph,
    filteredNodes,
    nodePositions,
    nodeMap,
    selectedNode,
    pathNodeSet,
    pathEdgePairs,
    handleCalculatePath,
    handleDeleteNode,
    handleDeleteEdge,
    handleNodeMouseDown,
    handleCanvasMouseDown,
    handleCanvasMouseMove,
    handleCanvasMouseUp,
    getCategoryColor,
  } = ctl;
  return (
    <>
      {/* Main Canvas + Responsive Inspector Split */}
      <div className="flex-1 flex flex-col xl:flex-row overflow-hidden relative min-h-0">
        {/* SVG Graph Canvas */}
        <div
          ref={canvasRef}
          onMouseDown={handleCanvasMouseDown}
          onMouseMove={handleCanvasMouseMove}
          onMouseUp={handleCanvasMouseUp}
          onMouseLeave={handleCanvasMouseUp}
          className={`flex-1 min-h-[260px] overflow-hidden relative flex items-center justify-center bg-[radial-gradient(ellipse_60%_50%_at_50%_50%,rgba(14,165,233,0.08),transparent)] ${
            isPanning ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          {activeGraph.nodes.length === 0 ? (
            <div className="max-w-sm px-6 text-center space-y-3 pointer-events-auto">
              <div className="w-11 h-11 rounded-2xl mx-auto flex items-center justify-center bg-cyan-500/10 border border-cyan-500/25 text-cyan-400">
                <GitGraph className="w-5 h-5" />
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">{t.wsGraphEmptyCustom}</p>
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setActivePanel('node')}
                  className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs cursor-pointer"
                >
                  {t.wsGraphAddNode}
                </button>
                <button
                  type="button"
                  onClick={() => setActivePanel('mermaid')}
                  className="px-3 py-1.5 rounded-lg border border-slate-700 hover:border-cyan-500/40 text-slate-200 text-xs cursor-pointer"
                >
                  {t.wsGraphImportMermaid}
                </button>
              </div>
            </div>
          ) : (
            <svg
              ref={svgRef}
              viewBox="0 0 640 480"
              style={{
                transform: `translate(${panOffset.x}px, ${panOffset.y}px) scale(${zoomLevel})`,
                transformOrigin: 'center center',
              }}
              className="w-full h-full max-w-full max-h-full select-none transition-transform duration-75"
            >
              <defs>
                <marker
                  id="graph-arrow"
                  viewBox="0 0 10 10"
                  refX="24"
                  refY="5"
                  markerWidth="5"
                  markerHeight="5"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 0 L 10 5 L 0 10 z" fill="#0ea5e9" opacity="0.65" />
                </marker>
              </defs>

              {/* Edges */}
              {activeGraph.edges.map((edge) => {
                const start = nodePositions[edge.source];
                const end = nodePositions[edge.target];
                if (!start || !end) return null;

                const isOnCalculatedPath = pathEdgePairs.has(`${edge.source}::${edge.target}`);
                const isHighlighted =
                  isOnCalculatedPath ||
                  (selectedNode &&
                    (selectedNode.id === edge.source || selectedNode.id === edge.target));

                return (
                  <g key={edge.id}>
                    <line
                      x1={start.x}
                      y1={start.y}
                      x2={end.x}
                      y2={end.y}
                      stroke={
                        isOnCalculatedPath ? '#34d399' : isHighlighted ? '#06b6d4' : '#334155'
                      }
                      strokeWidth={isOnCalculatedPath ? 3 : isHighlighted ? 2.2 : 1.2}
                      strokeDasharray={isHighlighted ? 'none' : '4 3'}
                      markerEnd="url(#graph-arrow)"
                      className="transition-all"
                    />
                    {edge.label && (
                      <text
                        x={(start.x + end.x) / 2}
                        y={(start.y + end.y) / 2 - 4}
                        fill={isOnCalculatedPath ? '#6ee7b7' : '#64748b'}
                        fontSize="8.5"
                        fontFamily="monospace"
                        textAnchor="middle"
                      >
                        {edge.label}
                      </text>
                    )}
                  </g>
                );
              })}

              {/* Nodes */}
              {filteredNodes.map((node) => {
                const pos = nodePositions[node.id];
                if (!pos) return null;
                const isSelected = selectedNode?.id === node.id;
                const isOnPath = pathNodeSet.has(node.id);
                const label = node.data?.label || node.id;

                return (
                  <g
                    key={node.id}
                    data-node="true"
                    transform={`translate(${pos.x}, ${pos.y})`}
                    onMouseDown={(e) => handleNodeMouseDown(e, node.id)}
                    onClick={() => {
                      if (suppressClickNodeRef.current === node.id) {
                        suppressClickNodeRef.current = null;
                        return;
                      }
                      setSelectedNodeId(node.id);
                    }}
                    className="cursor-pointer group"
                  >
                    <title>{label}</title>
                    <circle
                      r={isSelected ? 26 : isOnPath ? 23 : 20}
                      fill={isSelected ? '#0891b2' : isOnPath ? '#065f46' : '#0f172a'}
                      stroke={isSelected ? '#38bdf8' : isOnPath ? '#34d399' : '#334155'}
                      strokeWidth={isSelected || isOnPath ? 2.8 : 1.5}
                      className="transition-all duration-150 group-hover:stroke-cyan-400 group-hover:fill-slate-800"
                    />
                    <text
                      textAnchor="middle"
                      dy="34"
                      fill={isSelected ? '#ffffff' : isOnPath ? '#6ee7b7' : '#cbd5e1'}
                      fontSize="9.5"
                      fontWeight={isSelected ? 'bold' : 'normal'}
                      fontFamily="monospace"
                      className="pointer-events-none"
                    >
                      {label.length > 18 ? `${label.slice(0, 17)}…` : label}
                    </text>
                  </g>
                );
              })}
            </svg>
          )}

          <div className="absolute bottom-2 left-3 text-[10px] font-mono text-slate-500 pointer-events-none">
            {t.wsGraphDragHint} · {Math.round(zoomLevel * 100)}%
          </div>
        </div>

        {/* Selected Node Sidebar Inspector */}
        <div className="w-full xl:w-72 max-h-[44%] xl:max-h-none border-t xl:border-t-0 xl:border-l border-slate-800 bg-slate-900/60 p-3.5 flex flex-col space-y-3 overflow-y-auto text-xs shrink-0">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2">
            <div className="flex items-center gap-1.5 text-cyan-400 font-semibold">
              <GitGraph className="w-4 h-4" />
              <span>{t.wsGraphInspector}</span>
            </div>
            {graphMode === 'custom' && selectedNode && (
              <button
                type="button"
                onClick={() => handleDeleteNode(selectedNode.id)}
                title={t.removeBtn}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] text-rose-400 hover:bg-rose-500/15 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                <span>{t.removeBtn}</span>
              </button>
            )}
          </div>

          {selectedNode ? (
            <div className="space-y-3">
              <div>
                <span className="text-[10px] uppercase font-mono text-slate-500 font-bold">
                  {t.wsGraphNodeIdentity}
                </span>
                <h4 className="text-sm font-bold text-white mt-0.5">{selectedNode.data?.label}</h4>
                <p className="text-[11px] font-mono text-slate-400 mt-0.5">ID: {selectedNode.id}</p>
                {selectedNode.data?.category && (
                  <span
                    className={`inline-block mt-1.5 px-2 py-0.5 rounded text-[10px] font-mono border ${getCategoryColor(
                      selectedNode.data.category
                    )}`}
                  >
                    {selectedNode.data.category}
                  </span>
                )}
              </div>

              {selectedNode.data?.description && (
                <div>
                  <span className="text-[10px] uppercase font-mono text-slate-500 font-bold">
                    {t.wsGraphDescription}
                  </span>
                  <p className="text-xs text-slate-300 mt-1 leading-relaxed bg-slate-950 p-2 rounded-lg border border-slate-800 font-mono">
                    {selectedNode.data.description}
                  </p>
                </div>
              )}

              {/* Related Connections */}
              <div>
                <span className="text-[10px] uppercase font-mono text-slate-500 font-bold">
                  {t.wsGraphConnectedEdges}
                </span>
                <div className="space-y-1.5 mt-1">
                  {activeGraph.edges
                    .filter((e) => e.source === selectedNode.id || e.target === selectedNode.id)
                    .map((e) => {
                      const isOut = e.source === selectedNode.id;
                      const otherId = isOut ? e.target : e.source;
                      const otherNode = nodeMap.get(otherId);
                      return (
                        <div
                          key={e.id}
                          onClick={() => otherNode && setSelectedNodeId(otherNode.id)}
                          className="p-1.5 rounded-md bg-slate-950 border border-slate-800 hover:border-cyan-500/50 cursor-pointer flex items-center justify-between gap-1 text-[11px] transition-colors"
                        >
                          <span className="font-mono text-slate-300 truncate pr-1">
                            {otherNode?.data?.label || otherId}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            <span className="text-[9px] font-mono text-cyan-400 bg-cyan-950/60 px-1.5 py-0.5 rounded">
                              {e.label || (isOut ? '→ OUT' : '← IN')}
                            </span>
                            {graphMode === 'custom' && (
                              <button
                                type="button"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  handleDeleteEdge(e.id);
                                }}
                                className="p-0.5 text-slate-500 hover:text-rose-400 cursor-pointer"
                                aria-label={t.removeBtn}
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>

              {/* Shortest Dependency Path Calculator */}
              <div className="pt-2 border-t border-slate-800 space-y-2">
                <span className="text-[10px] uppercase font-mono text-slate-500 font-bold">
                  {t.wsGraphPathSolver}
                </span>
                <div className="flex items-center gap-1">
                  <select
                    value={pathFromNode || selectedNode.id}
                    onChange={(e) => setPathFromNode(e.target.value)}
                    className="flex-1 min-w-0 bg-slate-950 border border-slate-800 rounded p-1 text-[11px] text-slate-200 font-mono"
                  >
                    {activeGraph.nodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.data?.label}
                      </option>
                    ))}
                  </select>
                  <ArrowRight className="w-3 h-3 text-slate-500 shrink-0" />
                  <select
                    value={pathToNode}
                    onChange={(e) => setPathToNode(e.target.value)}
                    className="flex-1 min-w-0 bg-slate-950 border border-slate-800 rounded p-1 text-[11px] text-slate-200 font-mono"
                  >
                    <option value="">{t.wsGraphSelectTarget}</option>
                    {activeGraph.nodes
                      .filter((n) => n.id !== (pathFromNode || selectedNode.id))
                      .map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.data?.label}
                        </option>
                      ))}
                  </select>
                </div>
                <button
                  type="button"
                  onClick={handleCalculatePath}
                  disabled={!pathToNode}
                  className="w-full py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-white font-medium text-xs flex items-center justify-center gap-1 transition-colors cursor-pointer"
                >
                  <Sparkles className="w-3 h-3" />
                  <span>{t.wsGraphResolvePath}</span>
                </button>

                {calculatedPath !== null && (
                  <div className="p-2 rounded bg-cyan-950/30 border border-cyan-800 text-[11px] font-mono text-cyan-300">
                    <span className="text-[10px] text-slate-400 block mb-1">
                      {t.wsGraphOptimalPath}
                    </span>
                    {calculatedPath.length > 0
                      ? calculatedPath.map((id) => nodeMap.get(id)?.data?.label || id).join(' → ')
                      : t.wsGraphNoPath}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="text-slate-500 text-xs italic text-center py-8">
              {t.wsGraphSelectHint}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
