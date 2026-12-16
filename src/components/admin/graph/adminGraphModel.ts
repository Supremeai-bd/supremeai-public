// বাংলা মন্তব্য: ৪-লেভেল অ্যাডমিন গ্রাফ ডেটা ও ইন্টারকানেকশন ইঞ্জিনের facade (pure, zero mock data)।
import type { AdminGraphDataInput, GraphLevelView, GraphNodeItem } from './adminGraphTypes';
import { buildLevel1View } from './graphModel/level1';
import { buildLevel2View } from './graphModel/level2';
import { buildLevel3View } from './graphModel/leaves';

export function buildAdminGraphView(path: string[], input: AdminGraphDataInput): GraphLevelView {
  if (path.length === 0) return buildLevel1View(input);
  if (path.length === 1) return buildLevel2View(path[0], input);
  return buildLevel3View(path[0], path[1], input, buildLevel2View);
}

/** helper used by breadcrumbs & search across all levels */
export function findGraphNodeById(
  view: GraphLevelView,
  nodeId: string | null
): GraphNodeItem | null {
  if (!nodeId) return null;
  return view.nodes.find((n) => n.id === nodeId) ?? null;
}
