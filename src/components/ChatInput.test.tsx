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

  // বাংলা (#1129 D): "+" মেনুতে Gemini-ধাঁচের ছবি/ভিডিও এন্ট্রি + mini-prompt।
  it('creates an image from the + menu mini-prompt via the chat image intent (#1129 D)', () => {
    const onSendMessage = vi.fn();
    render(
      <ChatInput
        onSendMessage={onSendMessage}
        onStopStreaming={vi.fn()}
        isStreaming={false}
        activeModel={{ name: 'Auto' } as ModelDetail}
        onSelectModel={vi.fn()}
      />
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Attach files, prompt recipes, and starters' })
    );
    expect(screen.getByTestId('menu-create-image')).toBeVisible();
    expect(screen.getByTestId('menu-create-video')).toBeVisible();
    fireEvent.click(screen.getByTestId('menu-create-image'));
    fireEvent.change(screen.getByPlaceholderText('Describe the image…'), {
      target: { value: 'a red boat' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    expect(onSendMessage).toHaveBeenCalledWith('Create an image of a red boat');
  });

  it('seeds Video Studio with the + menu video prompt via dashboard action (#1129 D)', () => {
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent');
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
    fireEvent.click(screen.getByTestId('menu-create-video'));
    fireEvent.change(screen.getByPlaceholderText('Describe the video…'), {
      target: { value: 'monsoon promo' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    const videoCall = dispatchSpy.mock.calls.find(
      ([ev]) => (ev as CustomEvent).type === 'supremeai-dashboard-action'
    );
    expect(videoCall).toBeTruthy();
    const detail = (videoCall?.[0] as CustomEvent).detail as {
      action?: string;
      payload?: string;
    };
    expect(detail.action).toBe('open_video_studio');
    expect(detail.payload).toContain('monsoon promo');
  });
});
