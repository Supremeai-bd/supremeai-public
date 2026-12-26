import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * বাংলা মন্তব্য: সাব-ভিউ scroll চুক্তি — অ্যাপ শেল fixed-height, তাই প্রতিটি routed
 * view নিজে scroll করবে অথবা router-এর content এরিয়া scroll করবে। কোনোটাই না হলে
 * content viewport ছাড়ালে clip হয়ে scrollbar ছাড়া হারিয়ে যেত (AI Memory bug)।
 */
const read = (rel: string) => readFileSync(resolve(__dirname, rel), 'utf8');

describe('subview scroll contract', () => {
  it('router content area scrolls vertically instead of clipping views', () => {
    const router = read('AppSubviewRouter.tsx');
    expect(router).toContain('flex-1 min-h-0 min-w-0 flex overflow-y-auto');
  });

  it('formerly plain-flow views own a scrollable root', () => {
    const scrollableRoots: Array<[string, string]> = [
      ['../user/AiMemoryView.tsx', 'data-testid="ai-memory-view"'],
      ['../admin/AdminIntegrationsView.tsx', 'data-testid="admin-integrations-view"'],
      ['../admin/AdminOpsConfigView.tsx', 'data-testid="admin-ops-config-view"'],
      ['../admin/AdminToolAccessView.tsx', 'Supabase tool_access_policy'],
      ['../admin/AdminAgentRulesView.tsx', 'core /admin-api/agent-rules'],
      ['../admin/AdminArchitectureTopologyView.tsx', 'TopologyHeaderAndStrips'],
    ];
    for (const [file, marker] of scrollableRoots) {
      const src = read(file);
      expect(src, file).toContain(marker);
      expect(src, file).toMatch(/className="[^"]*flex-1 overflow-y-auto/);
    }
  });
});
