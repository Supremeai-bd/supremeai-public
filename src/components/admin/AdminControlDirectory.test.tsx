import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminControlDirectory } from './AdminControlDirectory';
import { consumeAdminSubView } from '../../config/adminSections';

vi.mock('../../utils/i18n', () => ({ useI18n: () => ({ lang: 'en' }) }));

describe('AdminControlDirectory', () => {
  afterEach(() => {
    cleanup();
    consumeAdminSubView('mcp-tower');
  });
  it('opens each use-case group from the overview', () => {
    const navigate = vi.fn();
    render(<AdminControlDirectory onNavigateTab={navigate} />);
    fireEvent.click(screen.getByRole('button', { name: /People & Business/ }));
    expect(navigate).toHaveBeenCalledWith('admin-group-users');
    expect(screen.getByRole('button', { name: /AI & Agent Operations/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Security & Governance/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Platform & Delivery/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Infrastructure & Runtime/ })).toBeInTheDocument();
  });
  it('finds tools and nested views across groups and preserves subview navigation', () => {
    const navigate = vi.fn();
    render(<AdminControlDirectory onNavigateTab={navigate} />);
    const input = screen.getByLabelText('Search all admin tools');
    fireEvent.change(input, { target: { value: 'packages' } });
    fireEvent.click(
      within(screen.getByLabelText('Search results')).getByRole('button', {
        name: /Plans & Packages/,
      })
    );
    expect(navigate).toHaveBeenCalledWith('packages');
    fireEvent.change(input, { target: { value: 'model registry' } });
    fireEvent.click(
      within(screen.getByLabelText('Search results')).getByRole('button', {
        name: /^Model Registry/,
      })
    );
    expect(navigate).toHaveBeenCalledWith('mcp-tower');
    expect(consumeAdminSubView('mcp-tower')).toBe('models');
    fireEvent.change(input, { target: { value: 'not-a-tool' } });
    expect(screen.getByText('No admin tools match your search.')).toHaveAttribute('role', 'status');
  });
});
