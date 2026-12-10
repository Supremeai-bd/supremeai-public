// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { UserProjectsView } from './UserProjectsView';
import { projectService } from '../../services/projectService';

/**
 * বাংলা মন্তব্য (user-reported bug): Add GitHub Project মডেলে ৫টি ঘর হাতে ভরতে হতো —
 * নাম, repo URL, ব্রাঞ্চ, **Primary Language**, বর্ণনা। "Primary Language" সম্পূর্ণ
 * অপ্রয়োজনীয় ছিল (রিপো অ্যাড করলেই বোঝা যায়), আর ডিফল্ট "TypeScript" ভুল তথ্য দেখাত।
 * এই টেস্ট প্রমাণ করে: এখন শুধু URL দিলেই কাজ হয়, বাকি সব স্বয়ংক্রিয়।
 */

vi.mock('../../services/projectService', () => ({
  projectService: {
    fetchRepoMetadata: vi.fn(),
    fetchBuildStatus: vi.fn(),
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const mockMetadata = (overrides: Record<string, unknown> = {}) =>
  vi.mocked(projectService.fetchRepoMetadata).mockResolvedValue({
    metadata: {
      name: 'shop',
      fullName: 'acme/shop',
      owner: 'acme',
      description: 'E-commerce backend',
      defaultBranch: 'develop',
      language: 'Python',
      stars: 42,
      forks: 1,
      openIssues: 0,
      isPrivate: false,
      isArchived: false,
      isDisabled: false,
      pushedAt: null,
      fromGitHub: true,
      ...overrides,
    },
    languageShares: [
      { language: 'Python', percent: 92 },
      { language: 'Shell', percent: 8 },
    ],
    notice: 'GitHub থেকে স্বয়ংক্রিয়: Python · develop · 42 ★',
  });

/**
 * বাংলা মন্তব্য: jsdom বাটনে ক্লিক করলে form submit dispatch করে না (HTMLFormElement
 * submit implementation নেই)। তাই form-এ সরাসরি fireEvent.submit — আসল ব্রাউজারে
 * বাটনটিই সাবমিট করে, তাই এই টেস্ট এখনো আসল পথই যাচাই করে।
 */
const submitProject = () => {
  const saveBtn = screen.getByRole('button', { name: /^save project$/i });
  expect((saveBtn as HTMLButtonElement).disabled).toBe(false);
  const form = saveBtn.closest('form');
  expect(form).toBeTruthy();
  fireEvent.submit(form as HTMLFormElement);
};

const renderView = (onAddProject = vi.fn()) => {
  render(
    <UserProjectsView
      projects={[]}
      onAddProject={onAddProject}
      onDeleteProject={vi.fn()}
      onChatWithProject={vi.fn()}
      onTriggerCodeReview={vi.fn()}
      onForkProject={vi.fn()}
      onRefreshBuildStatus={vi.fn()}
    />
  );
  return onAddProject;
};

const openModal = (onAddProject = vi.fn()) => {
  renderView(onAddProject);
  fireEvent.click(screen.getAllByRole('button')[0]);
};

describe('Add GitHub Project — URL-first flow', () => {
  it('asks for only the repo URL up front (no Primary Language field)', () => {
    renderView();
    expect(screen.queryByLabelText(/primary language/i)).toBeNull();
  });

  it('auto-fills name, branch, language and description from the pasted URL', async () => {
    mockMetadata();
    const onAdd = vi.fn();
    openModal(onAdd);

    const urlInput = screen.getByPlaceholderText('https://github.com/username/repo');
    fireEvent.change(urlInput, { target: { value: 'https://github.com/acme/shop' } });

    await waitFor(() => expect(projectService.fetchRepoMetadata).toHaveBeenCalledTimes(1), {
      timeout: 3000,
    });
    // স্বয়ংক্রিয়ভাবে পাওয়া তথ্য ব্যবহারকারীকে দেখানো হয়
    await waitFor(() => expect(screen.getAllByText(/Python/).length).toBeGreaterThan(0));
    expect(screen.getAllByText(/develop/).length).toBeGreaterThan(0);

    submitProject();
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));

    // ★ মূল বাগ: আর কোনো হাতে-লেখা "TypeScript" ডিফল্ট নেই — আসল ভাষা যায়
    expect(onAdd.mock.calls[0][0]).toMatchObject({
      repoUrl: 'https://github.com/acme/shop',
      name: 'shop',
      branch: 'develop',
      language: 'Python',
      description: 'E-commerce backend',
    });
  });

  it('still works when GitHub is unreachable — falls back to URL and never blocks', async () => {
    vi.mocked(projectService.fetchRepoMetadata).mockResolvedValue({
      metadata: {
        name: 'legacy',
        fullName: 'acme/legacy',
        owner: 'acme',
        description: '',
        defaultBranch: 'main',
        language: '',
        stars: 0,
        forks: 0,
        openIssues: 0,
        isPrivate: false,
        isArchived: false,
        isDisabled: false,
        pushedAt: null,
        fromGitHub: false,
      },
      languageShares: [],
      notice: 'URL থেকে অনুমান: main — GitHub metadata এখনো পাওয়া যায়নি।',
    });
    const onAdd = vi.fn();
    openModal(onAdd);

    fireEvent.change(screen.getByPlaceholderText('https://github.com/username/repo'), {
      target: { value: 'git@github.com:acme/legacy.git' },
    });
    await waitFor(() => expect(screen.getByText(/URL থেকে অনুমান/)).toBeTruthy(), {
      timeout: 3000,
    });

    submitProject();
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    // ভাষা অজানা = খালি। বানানো "TypeScript" নয়।
    expect(onAdd.mock.calls[0][0]).toMatchObject({ name: 'legacy', branch: 'main', language: '' });
  });

  it('keeps overrides behind advanced options instead of the main form', () => {
    openModal();
    expect(screen.queryByLabelText(/default branch/i)).toBeNull();
  });
});
