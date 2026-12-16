// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useBrowserTabController } from './useBrowserTabController';

const mockNavigateBrowser = vi.fn();
const mockRefreshBrowser = vi.fn();
const mockSubmitBrowserForm = vi.fn();
const mockExecuteBrowserProxyRpc = vi.fn();
const mockExecuteBrowserProxyStream = vi.fn();
const mockSetBrowserActiveVaultId = vi.fn();
const mockSetUseHomeTunnel = vi.fn();

const mockStoreState = {
  activeBrowserTabId: 'tab-1',
  browserUrl: 'https://example.com/docs',
  browserTitle: 'Example Docs',
  browserStatus: 'ready',
  browserHtml: '<h1>Hello</h1>',
  browserStatusCode: 200,
  browserTextPreview: 'Hello',
  browserHistoryStack: ['https://example.com/', 'https://example.com/docs'],
  browserHistoryIndex: 1,
  browserCapturedCookies: '',
  browserActiveVaultId: null,
  useHomeTunnel: false,
  navigateBrowser: mockNavigateBrowser,
  submitBrowserForm: mockSubmitBrowserForm,
  executeBrowserProxyRpc: mockExecuteBrowserProxyRpc,
  executeBrowserProxyStream: mockExecuteBrowserProxyStream,
  refreshBrowser: mockRefreshBrowser,
  setBrowserActiveVaultId: mockSetBrowserActiveVaultId,
  setUseHomeTunnel: mockSetUseHomeTunnel,
};

vi.mock('../../../stores/useWorkspaceStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../stores/useWorkspaceStore')>();
  return {
    ...actual,
    useWorkspaceStore: () => mockStoreState,
  };
});

vi.mock('../../../stores/useToastStore', () => ({
  toast: {
    info: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
  },
}));

vi.mock('../../../bridge/desktopBridge', () => ({
  fetchRemoteHomeTunnelStatus: vi.fn(async () => ({ online: false })),
  getHomeTunnelStatus: vi.fn(async () => null),
  isDesktopTauri: vi.fn(() => false),
  setHomeTunnelEnabled: vi.fn(async () => null),
}));

vi.mock('../../../utils/workspaceAuth', () => ({
  getWorkspaceAuthHeaders: vi.fn(() => ({})),
}));

vi.mock('../../../services/userMemoryService', () => ({
  getCachedSavedMemories: vi.fn(() => []),
  userMemoryService: { saveMemory: vi.fn(async () => undefined) },
}));

vi.mock('../../../utils/i18n', () => ({
  useI18n: () => ({ t: (k: string) => k }),
}));

describe('useBrowserTabController', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    mockStoreState.browserUrl = 'https://example.com/docs';
    mockStoreState.browserHistoryIndex = 1;
    mockStoreState.browserHistoryStack = ['https://example.com/', 'https://example.com/docs'];
  });

  it('derives navigation state, external URL safety, and domain metadata from workspace store', () => {
    const { result } = renderHook(() => useBrowserTabController());

    expect(result.current.urlInput).toBe('https://example.com/docs');
    expect(result.current.canGoBack).toBe(true);
    expect(result.current.canGoForward).toBe(false);
    expect(result.current.isExternalHttpUrl).toBe(true);
    expect(result.current.isGoogleStrictAuth).toBe(false);
    expect(result.current.activeVaultDomain).toBe('example.com');
    expect(result.current.isCurrentBookmarked).toBe(false);
  });

  it('toggles bookmarks cleanly and marks the active URL bookmarked', () => {
    const { result } = renderHook(() => useBrowserTabController());

    act(() => {
      result.current.handleToggleCurrentBookmark();
    });
    expect(result.current.isCurrentBookmarked).toBe(true);

    act(() => {
      result.current.handleToggleCurrentBookmark();
    });
    expect(result.current.isCurrentBookmarked).toBe(false);
  });

  it('submits typed URLs to navigateBrowser and handles Google strict-auth classification', () => {
    mockStoreState.browserUrl = 'https://accounts.google.com/signin';
    const { result } = renderHook(() => useBrowserTabController());

    expect(result.current.isGoogleStrictAuth).toBe(true);

    act(() => {
      result.current.setUrlInput('https://supremeai.bd/pricing');
    });
    act(() => {
      result.current.handleSubmit({ preventDefault: vi.fn() } as unknown as React.FormEvent);
    });
    expect(mockNavigateBrowser).toHaveBeenCalledWith('https://supremeai.bd/pricing');
  });
});
