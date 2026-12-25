import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  executeAppDashboardAction,
  type DashboardActionContext,
} from './executeAppDashboardAction';
import { useAiLabSeedStore } from '../../stores/useAiLabSeedStore';

function makeCtx(): DashboardActionContext & { handleSelectTab: ReturnType<typeof vi.fn> } {
  return {
    effectiveRole: 'user',
    createNewSession: vi.fn(),
    setActiveTab: vi.fn(),
    handleSelectTab: vi.fn(),
    setDockOpen: vi.fn(),
    setSidebarOpen: vi.fn(),
    handleToggleJarvis: vi.fn(),
  };
}

describe('executeAppDashboardAction — open_ai_lab', () => {
  beforeEach(() => {
    useAiLabSeedStore.getState().clearSeed();
  });

  it('seeds the Lab store and switches to the ai-lab tab', () => {
    const ctx = makeCtx();
    const payload = JSON.stringify({
      section: 'animate-image',
      seed: 'sunset over ocean',
      image: { name: 's.jpg', mimeType: 'image/jpeg', data: 'data:image/jpeg;base64,AAAA' },
    });
    const handled = executeAppDashboardAction('open_ai_lab', 'en', payload, ctx);
    expect(handled).toBe(true);
    expect(ctx.handleSelectTab).toHaveBeenCalledWith('ai-lab');
    const seed = useAiLabSeedStore.getState().seed;
    expect(seed?.section).toBe('animate-image');
    expect(seed?.query).toContain('sunset');
    expect(seed?.image?.name).toBe('s.jpg');
    expect(seed?.nonce).toBe(1);
  });

  it('still opens the Lab (default section) on a malformed payload', () => {
    const ctx = makeCtx();
    const handled = executeAppDashboardAction('open_ai_lab', 'bn', 'not-json', ctx);
    expect(handled).toBe(true);
    expect(ctx.handleSelectTab).toHaveBeenCalledWith('ai-lab');
    expect(useAiLabSeedStore.getState().seed?.section).toBe('deep-research');
  });
});
