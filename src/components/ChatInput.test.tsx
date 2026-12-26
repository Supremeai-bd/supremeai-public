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
    expect(screen.getByText('Deep research on')).toBeVisible();
  });

  it('prefills an image-creation prompt from the + menu (#1129 slice D)', () => {
    const { container } = render(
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
    expect(screen.getByTestId('create-image-option')).toBeVisible();
    fireEvent.click(screen.getByTestId('create-image-option'));
    const textarea = container.querySelector('textarea');
    expect(textarea?.value.trim()).toBe('Create an image of a beautiful sunset');
  });

  it('opens Video Studio with the current draft as idea from the + menu (#1129 slice D)', () => {
    const received: unknown[] = [];
    const listener = (ev: Event) => received.push((ev as CustomEvent).detail);
    window.addEventListener('supremeai-dashboard-action', listener);
    try {
      const { container } = render(
        <ChatInput
          onSendMessage={vi.fn()}
          onStopStreaming={vi.fn()}
          isStreaming={false}
          activeModel={{ name: 'Auto' } as ModelDetail}
          onSelectModel={vi.fn()}
        />
      );
      const textarea = container.querySelector('textarea');
      fireEvent.change(textarea as HTMLTextAreaElement, {
        target: { value: 'a cat riding a skateboard' },
      });
      fireEvent.click(
        screen.getByRole('button', { name: 'Attach files, prompt recipes, and starters' })
      );
      fireEvent.click(screen.getByTestId('create-video-option'));
      expect(received).toHaveLength(1);
      const detail = received[0] as { action: string; payload: string };
      expect(detail.action).toBe('open_video_studio');
      expect(JSON.parse(detail.payload)).toEqual({ idea: 'a cat riding a skateboard' });
    } finally {
      window.removeEventListener('supremeai-dashboard-action', listener);
    }
  });
});
