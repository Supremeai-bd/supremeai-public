import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ChatInput } from './ChatInput';
import type { ModelDetail } from '../types';

vi.mock('../utils/i18n', async () => {
  const { EN_DICT } = await import('../locales/en');
  return { useI18n: () => ({ t: EN_DICT, lang: 'en' }) };
});

describe('ChatInput progressive disclosure', () => {
  afterEach(cleanup);

  it('keeps upload immediate and advanced controls available without changing their state', () => {
    render(
      <ChatInput
        onSendMessage={vi.fn()}
        onStopStreaming={vi.fn()}
        isStreaming={false}
        activeModel={{ name: 'Auto' } as ModelDetail}
        onSelectModel={vi.fn()}
      />
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Attach files, prompt recipes, and starters' })
    );
    expect(screen.getByText('Upload Image / Document')).toBeVisible();
    const advanced = screen.getByText('More options').closest('details');
    expect(advanced).not.toHaveAttribute('open');
    expect(screen.getByTestId('toggle-deep-research')).not.toBeVisible();
    fireEvent.click(screen.getByText('More options'));
    expect(advanced).toHaveAttribute('open');
    expect(screen.getByTestId('toggle-deep-research')).toBeVisible();
    fireEvent.click(screen.getByTestId('toggle-deep-research'));
    expect(screen.getByText('Deep Research On')).toBeVisible();
  });
});
