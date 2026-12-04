import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ModelDetail } from '../../types';
import { EN_DICT } from '../../locales/en';
import { BN_DICT } from '../../locales/bn';
import { ChatContextChip } from './ChatContextChip';

const locale = vi.hoisted(() => ({ current: 'en', auto: false }));

vi.mock('../../services/userPreferencesSyncBus', () => ({ schedulePreferencesPatch: vi.fn() }));
vi.mock('../../utils/i18n', () => ({
  useI18n: () => ({ t: locale.current === 'bn' ? BN_DICT : EN_DICT }),
}));
vi.mock('../../utils/modelRouting', () => ({ isAutoModelRoutingActive: () => locale.auto }));

const model = { name: 'Supreme Coder' } as ModelDetail;

afterEach(() => {
  cleanup();
  locale.current = 'en';
  locale.auto = false;
});

// বাংলা মন্তব্য (#512): header-এ কথোপকথন + মডেল context — দৃশ্যমান ও screen reader উভয়ের জন্য।
describe('ChatContextChip', () => {
  it('shows the session title and the selected model, with a full sentence for screen readers', () => {
    render(<ChatContextChip title="Fix login bug" activeModel={model} />);
    const chip = screen.getByTestId('chat-context-chip');
    expect(chip).toHaveTextContent('Fix login bug');
    expect(chip).toHaveTextContent('Supreme Coder');
    expect(
      screen.getByText('Current conversation: Fix login bug, model Supreme Coder')
    ).toHaveClass('sr-only');
    expect(chip).toHaveAttribute('title', 'Fix login bug · Supreme Coder');
  });

  it('uses the Auto label when auto routing is active and falls back to "New chat"', () => {
    locale.auto = true;
    render(<ChatContextChip title="   " activeModel={model} />);
    const chip = screen.getByTestId('chat-context-chip');
    expect(chip).toHaveTextContent(EN_DICT.newChat);
    expect(chip).toHaveTextContent(EN_DICT.autoModelTitle);
    expect(chip).not.toHaveTextContent('Supreme Coder');
  });

  it('shows the naming state while a title is generated, in Bangla too', () => {
    locale.current = 'bn';
    render(<ChatContextChip title="SupremeAI Chat" activeModel={model} isGeneratingTitle />);
    const chip = screen.getByTestId('chat-context-chip');
    expect(chip).toHaveTextContent(BN_DICT.generatingTitleLabel);
    expect(screen.getByText(/^বর্তমান কথোপকথন:/)).toHaveClass('sr-only');
  });
});
