import type { GraphNode } from '../../../services/graphService';

type GraphBuilderNodeSelectProps = {
  nodes: GraphNode[];
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
};

export function GraphBuilderNodeSelect({
  nodes,
  value,
  onChange,
  ariaLabel,
}: GraphBuilderNodeSelectProps) {
  return (
    <select
      value={value}
      onChange={(event) => onChange(event.target.value)}
      aria-label={ariaLabel}
      className="bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs text-slate-100"
    >
      {nodes.map((node) => (
        <option key={node.id} value={node.id}>
          {node.data.label}
        </option>
      ))}
    </select>
  );
}
