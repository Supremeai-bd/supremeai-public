import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
const turnstile = vi.hoisted(() => ({ siteKey: vi.fn(async () => '') }));
vi.mock('../utils/turnstile', () => ({ fetchTurnstileSiteKey: turnstile.siteKey }));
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

  it('keeps projects visible and secondary tools available under Workspace', () => {
    const props = renderSidebar([]);
    fireEvent.click(screen.getByText('My Projects'));
    expect(props.onSelectTab).toHaveBeenCalledWith('user-projects');
    expect(screen.queryByTestId('sidebar-boost-limit')).toBeNull();
    const workspace = screen.getByRole('button', { name: 'Workspace' });
    expect(workspace).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(workspace);
    expect(workspace).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByTestId('sidebar-boost-limit'));
    expect(props.onSelectTab).toHaveBeenCalledWith('boost-limit');
  });

  it('has no Plan & Usage or Team & Members tab (even with Workspace expanded)', () => {
    renderSidebar([]);
    fireEvent.click(screen.getByText('Workspace'));
    expect(screen.queryByText('Plan & Usage')).toBeNull();
    expect(screen.queryByText('Team & Members')).toBeNull();
  });

  it('opens the Video Studio from the Workspace group and marks it active', () => {
    // বাংলা মন্তব্য: আগে VideoStudioView-এর কোনো রুট/লিংক ছিল না — স্টুডিও অদৃশ্য ছিল।
    const props = renderSidebar([]);
    fireEvent.click(screen.getByText('Workspace'));
    fireEvent.click(screen.getByTestId('sidebar-video-studio'));
    expect(props.onSelectTab).toHaveBeenCalledWith('video-studio');
    cleanup();
    renderSidebar([], { activeTab: 'video-studio' });
    fireEvent.click(screen.getByText('Workspace'));
    expect(screen.getByTestId('sidebar-video-studio').className).toContain('font-medium');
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

  it('asks for accessible confirmation before deleting a conversation (#512)', () => {
    const props = renderSidebar([session('d1', 'Budget notes', 'numbers', 100)]);
    const deleteBtn = screen.getByRole('button', { name: 'Delete conversation' });
    deleteBtn.focus();
    fireEvent.click(deleteBtn);

    // বাংলা মন্তব্য: ক্লিকেই মুছে যায় না — আগে dialog, focus নিরাপদ Cancel-এ।
    expect(props.onDeleteSession).not.toHaveBeenCalled();
    const dialog = screen.getByRole('alertdialog', { name: 'Delete this conversation?' });
    expect(dialog.textContent).toContain('Budget notes');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(props.onDeleteSession).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(deleteBtn);

    fireEvent.click(deleteBtn);
    const confirmBtn = screen
      .getAllByRole('button', { name: 'Delete conversation' })
      .find((el) => screen.getByRole('alertdialog').contains(el))!;
    fireEvent.click(confirmBtn);
    expect(props.onDeleteSession).toHaveBeenCalledWith('d1');
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('gives chat-row actions at least 24px targets and grows them for touch (#512)', () => {
    renderSidebar([session('t1', 'Touch row', 'hi', 100)], { onTogglePinSession: vi.fn() });
    const group = screen.getByRole('group', { name: 'Conversation actions' });
    const buttons = Array.from(group.querySelectorAll('button'));
    expect(buttons).toHaveLength(3);
    for (const btn of buttons) {
      expect(btn.className).toContain('size-6');
      expect(btn.className).toContain('pointer-coarse:size-8');
      expect(btn.getAttribute('aria-label')).toBeTruthy();
    }
    expect(
      screen.getByRole('button', { name: 'Pin conversation' }).getAttribute('aria-pressed')
    ).toBe('false');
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

      // Admin Console button is rendered directly in Sidebar (like Monthly Credits), outside popup
      const adminBtn = screen.getByTestId('sidebar-admin-console-btn');
      expect(adminBtn).toBeTruthy();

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
      const popover = screen.getByTestId('sidebar-user-menu-popover');
      expect(popover).toBeTruthy();
      expect(popover.contains(adminBtn)).toBe(false);
      expect(screen.queryByTestId('profile-menu-shortcuts-btn')).toBeNull();
      expect(screen.getByTestId('profile-menu-theme-row')).toBeTruthy();
      expect(screen.getByTestId('mock-theme-popover')).toBeTruthy();
      // Collapsed saved summary shown initially; dropdowns hidden until Change is clicked
      expect(screen.getByTestId('profile-menu-language-summary').textContent).toBe('English');
      expect(screen.queryByTestId('profile-menu-language-select')).toBeNull();
      expect(screen.queryByTestId('profile-menu-local-language-select')).toBeNull();
      expect(screen.getByTestId('profile-menu-settings-btn')).toBeTruthy();
      expect(screen.getByTestId('mock-platform-downloads-card')).toBeTruthy();

      // Clicking Change opens main language select; selecting Bangla reveals sub-language select
      fireEvent.click(screen.getByTestId('profile-menu-language-edit'));
      fireEvent.change(screen.getByTestId('profile-menu-language-select'), {
        target: { value: 'bn' },
      });
      // Not committed yet until Save is clicked
      expect(useAppPreferencesStore.getState().language).toBe('en');
      const localSelect = screen.getByTestId('profile-menu-local-language-select');
      expect(localSelect).toBeTruthy();

      fireEvent.change(localSelect, { target: { value: 'bn-ctg' } });
      fireEvent.click(screen.getByTestId('profile-menu-language-save'));

      expect(useAppPreferencesStore.getState().language).toBe('bn-ctg');
      expect(screen.queryByTestId('profile-menu-language-select')).toBeNull();
      expect(screen.queryByTestId('profile-menu-local-language-select')).toBeNull();
      expect(screen.getByTestId('profile-menu-language-summary').textContent).toBe(
        'বাংলা > চাটগাঁইয়া'
      );

      // Re-open edit to pick Kolkata Bangla accent and Save
      fireEvent.click(screen.getByTestId('profile-menu-language-edit'));
      fireEvent.change(screen.getByTestId('profile-menu-local-language-select'), {
        target: { value: 'bn-in' },
      });
      fireEvent.click(screen.getByTestId('profile-menu-language-save'));
      expect(ttsService.getConfig().banglaAccent).toBe('bn-in');
      expect(screen.getByTestId('profile-menu-language-summary').textContent).toBe(
        'বাংলা > প্রমিত বাংলা (কলকাতা)'
      );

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

// বাংলা মন্তব্য (#512): sidebar খোলা থাকলে guest footer-এ একটিই primary sign-in CTA; status row trigger নয়।
describe('Sidebar guest footer login CTA', () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('renders the guest identity as status text and a single Sign In / Sign Up button', () => {
    renderSidebar([], { isGuest: true });
    const status = screen.getByTestId('sidebar-guest-status');
    expect(status.tagName).toBe('DIV');
    expect(status).toHaveTextContent('Limited guest session');
    expect(screen.queryByText('Click to sign in directly')).toBeNull();
    expect(screen.getAllByRole('button', { name: /sign in \/ sign up/i })).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: /sign in \/ sign up/i }));
    expect(screen.getByPlaceholderText('Email address')).toBeInTheDocument();
  });

  // বাংলা মন্তব্য (#714): এজ Turnstile চালু থাকলে টোকেনহীন ইনলাইন login কখনো পাঠানো হয় না।
  it('opens the full sign-in dialog instead of the inline form when Turnstile is enabled', async () => {
    turnstile.siteKey.mockResolvedValue('0xSITEKEY');
    const props = renderSidebar([], { isGuest: true, onRequestAuth: vi.fn() });
    await waitFor(() => expect(turnstile.siteKey).toHaveBeenCalled());
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /sign in \/ sign up/i }));
    expect(props.onRequestAuth).toHaveBeenCalledTimes(1);
    expect(screen.queryByPlaceholderText('Email address')).toBeNull();
    turnstile.siteKey.mockResolvedValue('');
  });

  it('routes an inline submit to the dialog if Turnstile turns out to be enabled', async () => {
    const login = vi.fn(async () => true);
    useAuthStore.setState({ login } as never);
    turnstile.siteKey.mockResolvedValueOnce('').mockResolvedValue('0xSITEKEY');
    const props = renderSidebar([], { isGuest: true, onRequestAuth: vi.fn() });
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /sign in \/ sign up/i }));
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'a@b.co' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'pw-123456' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Sign in' }));
    await waitFor(() => expect(props.onRequestAuth).toHaveBeenCalledTimes(1));
    expect(login).not.toHaveBeenCalled();
    turnstile.siteKey.mockResolvedValue('');
  });
});
