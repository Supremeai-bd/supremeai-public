import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Sidebar } from './Sidebar';
import type { AuthUser, ChatSession } from '../types';
import { FOCUS_CHAT_SEARCH_EVENT } from '../utils/chatSearch';
import { useCustomerStore } from '../stores/useCustomerStore';
import { useAppPreferencesStore } from '../stores/useAppPreferencesStore';
import { useAuthStore } from '../stores/useAuthStore';
import { ttsService } from '../services/ttsService';

vi.mock('./common/PlatformDownloadsCard', () => ({
  PlatformDownloadsCard: () => <div data-testid="mock-platform-downloads-card">Get Apps & IDE</div>,
}));
vi.mock('./theme/ThemeControlPopover', () => ({
  ThemeControlPopover: () => <div data-testid="mock-theme-popover">Theme</div>,
}));

const session = (id: string, title: string, content: string, updatedAt: number): ChatSession =>
  ({
    id,
    title,
    createdAt: updatedAt,
    updatedAt,
    messages: [{ id: `${id}-m`, role: 'user', content }],
  }) as unknown as ChatSession;

function renderSidebar(sessions: ChatSession[], overrides: Record<string, unknown> = {}) {
  const props = {
    sessions,
    activeSessionId: '',
    onSelectSession: vi.fn(),
    onDeleteSession: vi.fn(),
    onRenameSession: vi.fn(),
    onNewSession: vi.fn(),
    isOpen: true,
    onToggleOpen: vi.fn(),
    onSelectTab: vi.fn(),
    activeTab: 'chat',
    ...overrides,
  };
  render(<Sidebar {...props} />);
  return props;
}

describe('Sidebar chat search (replaces the All Conversations tab)', () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('has no Plan & Usage or Team & Members tab (even with Workspace expanded)', () => {
    renderSidebar([]);
    fireEvent.click(screen.getByText('Workspace'));
    expect(screen.queryByText('Plan & Usage')).toBeNull();
    expect(screen.queryByText('Team & Members')).toBeNull();
  });

  it('has no All Conversations tab button', () => {
    renderSidebar([]);
    expect(screen.queryByText('All Conversations')).toBeNull();
    expect(screen.getByTestId('sidebar-chat-search')).toBeTruthy();
  });

  it('filters by message content, shows a snippet and opens the chat', () => {
    const props = renderSidebar([
      session('a', 'Login page', 'Build a login form with Supabase auth', 100),
      session('b', 'Poem', 'Write a poem about rain', 200),
    ]);
    fireEvent.change(screen.getByTestId('sidebar-chat-search'), {
      target: { value: 'supabase' },
    });
    const results = screen.getByTestId('sidebar-search-results');
    expect(results.textContent).toContain('Login page');
    expect(results.textContent).not.toContain('Poem');
    expect(screen.getByTestId('sidebar-search-snippet').textContent).toContain('Supabase');
    fireEvent.click(screen.getByText('Login page'));
    expect(props.onSelectSession).toHaveBeenCalledWith('a');
    expect(props.onSelectTab).toHaveBeenCalledWith('chat');
  });

  it('shows an empty state and clears with Escape', () => {
    renderSidebar([session('a', 'Login page', 'hello', 100)]);
    const input = screen.getByTestId('sidebar-chat-search');
    fireEvent.change(input, { target: { value: 'zzz' } });
    expect(screen.getByText('No chat matches that search.')).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByTestId('sidebar-search-results')).toBeNull();
  });

  it('lists every chat via "Show all" instead of a separate page', () => {
    const many = Array.from({ length: 30 }, (_, i) => session(`s${i}`, `Chat ${i}`, 'x', i));
    renderSidebar(many);
    expect(screen.queryByText('Chat 0')).toBeNull();
    fireEvent.click(screen.getByTestId('sidebar-show-all-chats'));
    expect(screen.getByText('Chat 0')).toBeTruthy();
  });

  it('hides and unhides the Recent Chats section cleanly', () => {
    renderSidebar([session('r1', 'Release Plan', 'ship it', 100)]);
    expect(screen.getByTestId('sidebar-recent-chats-list')).toBeTruthy();
    expect(screen.getByText('Release Plan')).toBeTruthy();

    fireEvent.click(screen.getByTestId('sidebar-recent-chats-toggle'));
    expect(screen.queryByTestId('sidebar-recent-chats-list')).toBeNull();
    expect(screen.queryByText('Release Plan')).toBeNull();

    fireEvent.click(screen.getByTestId('sidebar-recent-chats-toggle'));
    expect(screen.getByTestId('sidebar-recent-chats-list')).toBeTruthy();
    expect(screen.getByText('Release Plan')).toBeTruthy();
  });

  it('syncs Settings username live, puts Theme & Language hierarchy in popup, removes Jump shortcut, and routes Monthly Credits to Boost limit', () => {
    const adminUser: AuthUser = {
      id: 'u-1',
      name: 'Old Name',
      email: 'admin@supremeai.dev',
      role: 'admin',
      isAdminEligible: true,
      plan: 'Enterprise',
    };
    const originalSettings = useCustomerStore.getState().userSettings;
    const originalAuth = useAuthStore.getState().authUser;
    const originalLang = useAppPreferencesStore.getState().language;
    const originalBanglaAccent = ttsService.getConfig().banglaAccent;

    try {
      act(() => {
        useAuthStore.setState({ authUser: adminUser });
        useCustomerStore.setState({
          userSettings: { ...originalSettings, name: 'Old Name' },
        });
        useAppPreferencesStore.getState().setLanguage('en');
        ttsService.updateConfig({ banglaAccent: 'bn-bd' });
      });

      const props = renderSidebar([], { authUser: adminUser, isGuest: false });
      expect(screen.getByTestId('sidebar-user-name').textContent).toBe('Old Name');
      // Theme button is moved inside popup (not cluttering the footer while closed)
      expect(screen.queryByTestId('mock-theme-popover')).toBeNull();

      // Monthly Credits redirects directly to Boost your limit (not user-billing)
      fireEvent.click(screen.getByTestId('sidebar-monthly-credits-btn'));
      expect(props.onSelectTab).toHaveBeenCalledWith('boost-limit');
      expect(props.onSelectTab).not.toHaveBeenCalledWith('user-billing');

      // Update name via Settings store — Sidebar updates immediately
      act(() => {
        useCustomerStore.getState().updateSettings({ name: 'Nabil Ahmed' }, true);
      });
      expect(screen.getByTestId('sidebar-user-name').textContent).toBe('Nabil Ahmed');
      expect(useAuthStore.getState().authUser?.name).toBe('Nabil Ahmed');

      // Clicking username opens the popup instead of jumping straight to Settings
      fireEvent.click(screen.getByTestId('sidebar-user-menu-trigger'));
      expect(props.onSelectTab).not.toHaveBeenCalledWith('user-settings');
      expect(screen.getByTestId('sidebar-user-menu-popover')).toBeTruthy();
      expect(screen.queryByTestId('profile-menu-shortcuts-btn')).toBeNull();
      expect(screen.getByTestId('profile-menu-theme-row')).toBeTruthy();
      expect(screen.getByTestId('mock-theme-popover')).toBeTruthy();
      expect(screen.getByTestId('profile-menu-language-select')).toBeTruthy();
      expect(screen.queryByTestId('profile-menu-local-language-select')).toBeNull();
      expect(screen.getByTestId('sidebar-admin-console-btn')).toBeTruthy();
      expect(screen.getByTestId('profile-menu-settings-btn')).toBeTruthy();
      expect(screen.getByTestId('mock-platform-downloads-card')).toBeTruthy();

      // Selecting Bangla reveals the Local Language hierarchy dropdown
      fireEvent.change(screen.getByTestId('profile-menu-language-select'), {
        target: { value: 'bn' },
      });
      expect(useAppPreferencesStore.getState().language).toBe('bn');
      const localSelect = screen.getByTestId('profile-menu-local-language-select');
      expect(localSelect).toBeTruthy();

      // Selecting regional Bangla variant updates store / TTS accent cleanly
      fireEvent.change(localSelect, { target: { value: 'bn-ctg' } });
      expect(useAppPreferencesStore.getState().language).toBe('bn-ctg');
      fireEvent.change(localSelect, { target: { value: 'bn-in' } });
      expect(ttsService.getConfig().banglaAccent).toBe('bn-in');

      // Settings button inside popup navigates to user-settings and closes popup
      fireEvent.click(screen.getByTestId('profile-menu-settings-btn'));
      expect(props.onSelectTab).toHaveBeenCalledWith('user-settings');
      expect(screen.queryByTestId('sidebar-user-menu-popover')).toBeNull();
    } finally {
      act(() => {
        useCustomerStore.setState({ userSettings: originalSettings });
        useAuthStore.setState({ authUser: originalAuth });
        useAppPreferencesStore.getState().setLanguage(originalLang);
        ttsService.updateConfig({ banglaAccent: originalBanglaAccent });
      });
    }
  });

  it('focuses the search box when asked by voice/chat ("open history")', async () => {
    vi.useFakeTimers();
    try {
      renderSidebar([]);
      act(() => {
        window.dispatchEvent(new Event(FOCUS_CHAT_SEARCH_EVENT));
        vi.runAllTimers();
      });
      expect(document.activeElement).toBe(screen.getByTestId('sidebar-chat-search'));
    } finally {
      vi.useRealTimers();
    }
  });
});
